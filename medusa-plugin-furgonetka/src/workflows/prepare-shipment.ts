import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"
import { createStep, createWorkflow, StepResponse, WorkflowResponse } from "@medusajs/framework/workflows-sdk"
import { describe, FurgonetkaError, toMedusaError, type Issue } from "../lib/errors"
import type { Parcel } from "../lib/options"
import { insureCash, packItems } from "../lib/parcels"
import { buildPayload, missingFields, type Address } from "../lib/payload"
import { readChoice, type Delivery } from "../lib/services"
import { shipments, type Shipment } from "../lib/shipments"
import { FURGONETKA_MODULE } from "../modules/furgonetka"
import type FurgonetkaModuleService from "../modules/furgonetka/service"

/** What a person may change before the shipment is ordered. */
export type ShipmentChanges = {
  service?: string
  service_id?: number | null
  delivery?: Delivery
  point_id?: string | null
  parcels?: Parcel[]
  contents?: string | null
  cod_amount?: number | null
}

export type PrepareShipmentInput = { order_id: string; fulfillment_id: string; changes?: ShipmentChanges }

type Fulfillment = {
  id: string
  provider_id: string | null
  location_id: string | null
  shipping_option_id: string | null
  canceled_at: string | null
  data: Record<string, unknown> | null
  delivery_address: Address | null
  items: { quantity: number; line_item_id: string | null }[]
}

type Order = {
  id: string
  display_id: number
  email: string | null
  currency_code: string
  shipping_address: Address | null
  shipping_methods: { shipping_option_id: string | null; data: Record<string, unknown> | null }[]
  items: {
    id: string
    unit_price: number
    variant?: Record<"weight" | "length" | "width" | "height", number | null> & {
      product?: Record<"weight" | "length" | "width" | "height", number | null>
    }
  }[]
  fulfillments: Fulfillment[]
}

const SIZES = ["weight", "length", "width", "height"] as const

async function loadOrder(container: MedusaContainer, { order_id, fulfillment_id }: PrepareShipmentInput) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "order",
    filters: { id: order_id },
    fields: [
      "id",
      "display_id",
      "email",
      "currency_code",
      "shipping_address.*",
      "shipping_methods.shipping_option_id",
      "shipping_methods.data",
      "items.id",
      "items.unit_price",
      ...SIZES.flatMap((size) => [`items.variant.${size}`, `items.variant.product.${size}`]),
      "fulfillments.*",
      "fulfillments.items.quantity",
      "fulfillments.items.line_item_id",
      "fulfillments.delivery_address.*",
    ],
  })
  const order = data[0] as unknown as Order | undefined
  const fulfillment = order?.fulfillments?.find((entry) => entry?.id === fulfillment_id)
  if (!order || !fulfillment) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, `Order ${order_id} has no fulfillment ${fulfillment_id}`)
  }

  const { data: locations } = await query.graph({
    entity: "stock_location",
    filters: { id: fulfillment.location_id ?? "" },
    fields: ["name", "address.*"],
  })
  const location = locations[0] as unknown as { name: string; address: Address | null } | undefined
  return { order, fulfillment, location }
}

const prepareStep = createStep("prepare-furgonetka-shipment", async (input: PrepareShipmentInput, { container }) => {
  const service = container.resolve<FurgonetkaModuleService>(FURGONETKA_MODULE)
  const { core } = service
  try {
    const { options } = core
    const store = shipments(core)
    const { order, fulfillment, location } = await loadOrder(container, input)
    if (fulfillment.canceled_at) {
      throw new FurgonetkaError("rejected", "This fulfillment is canceled")
    }

    const existing = await store.find({ fulfillment_id: fulfillment.id })
    if (existing && !["problem", "draft", "canceled"].includes(existing.status)) {
      throw new FurgonetkaError("rejected", "This shipment is already ordered, so it can't be changed")
    }

    const { changes = {} } = input
    const method =
      order.shipping_methods.find((entry) => entry.shipping_option_id === fulfillment.shipping_option_id) ??
      order.shipping_methods[0]
    const sold =
      readChoice(fulfillment.data?.furgonetka as Record<string, unknown>) ??
      readChoice(method?.data?.furgonetka as Record<string, unknown>)
    const point = fulfillment.data?.point_id ?? method?.data?.point_id
    // An order sent with another provider can still go through Furgonetka, once a person picks the carrier.
    const choice = {
      service: changes.service ?? existing?.service ?? sold?.service ?? "",
      delivery: changes.delivery ?? existing?.delivery ?? sold?.delivery ?? ("address" as const),
      service_id: changes.service ? changes.service_id : (existing?.service_id ?? sold?.service_id),
    }
    if (!choice.service) {
      throw new FurgonetkaError("rejected", "Choose a carrier")
    }

    const lines = fulfillment.items.map((entry) => ({
      quantity: Number(entry.quantity),
      line: order.items.find((item) => item.id === entry.line_item_id),
    }))
    const packed = packItems(
      lines.map(({ quantity, line }) => ({
        quantity,
        ...Object.fromEntries(SIZES.map((size) => [size, line?.variant?.[size] ?? line?.variant?.product?.[size]])),
      })),
      options
    )
    const parcels: Parcel[] = changes.parcels ?? existing?.parcels ?? [packed.parcel]
    if (options.insure && !changes.parcels && !existing && order.currency_code.toLowerCase() === "pln") {
      parcels[0].value = lines.reduce((sum, { quantity, line }) => sum + Number(line?.unit_price ?? 0) * quantity, 0)
    }

    const pick = <K extends "point_id" | "contents" | "cod_amount">(key: K, fallback: Shipment[K]): Shipment[K] =>
      (changes[key] !== undefined ? changes[key] : (existing?.[key] ?? fallback)) as Shipment[K]
    const cash = pick("cod_amount", null)
    const fields = {
      order_id: order.id,
      environment: options.environment,
      service: choice.service,
      service_id: null as number | null,
      delivery: choice.delivery,
      point_id: choice.delivery === "point" ? pick("point_id", typeof point === "string" ? point : null) : null,
      parcels: insureCash(parcels, cash),
      estimated: changes.parcels ? false : (existing?.estimated ?? packed.estimated),
      contents: pick("contents", null),
      cod_amount: cash,
    }

    // A canceled shipment starts over as a new package.
    const reusable = existing && existing.status !== "canceled" ? existing.package_id : null
    let result: Partial<Shipment>
    try {
      const serviceId = await core.serviceId({ ...choice, service_id: choice.service_id ?? undefined })
      fields.service_id = serviceId
      const payload = buildPayload({
        options,
        from: location ? { ...location.address, name: location.name } : null,
        to: fulfillment.delivery_address?.address_1 ? fulfillment.delivery_address : order.shipping_address,
        email: order.email,
        serviceId,
        delivery: fields.delivery,
        pointId: fields.point_id,
        parcels: fields.parcels,
        contents: fields.contents,
        // Furgonetka refuses a "#" here.
        reference: String(order.display_id),
        codAmount: fields.cod_amount,
      })
      let issues: Issue[] = missingFields(payload, fields.delivery)
      if (!issues.length) {
        issues = await core.client.validate(payload)
      }
      if (issues.length) {
        result = { status: "problem", issues, error: null, package_id: reusable, price_gross: null, price_net: null }
      } else {
        const saved = await core.client.savePackage(payload, reusable).catch((error) => {
          // Somebody removed the draft in the Furgonetka panel.
          if (error instanceof FurgonetkaError && error.code === "not_found" && reusable) {
            return core.client.savePackage(payload)
          }
          throw error
        })
        const price = saved.price ?? (await core.client.package(saved.id)).price
        result = {
          status: price ? "draft" : "problem",
          issues: null,
          error: price ? null : "Furgonetka gave no price for this shipment",
          package_id: saved.id,
          price_gross: price?.gross ?? null,
          price_net: price?.net ?? null,
          price_info: price?.info ?? null,
        }
      }
    } catch (error) {
      if (!(error instanceof FurgonetkaError)) {
        throw error
      }
      // Kept on the shipment, so the person sees on the order what is wrong.
      result = { status: "problem", error: describe(error), issues: error.issues, package_id: reusable }
    }

    if (!existing) {
      const { id } = await service.createFurgonetkaShipments({
        fulfillment_id: fulfillment.id,
        ...fields,
        ...result,
      } as never)
      return new StepResponse(await store.get(id))
    }
    const moved = await store.move(existing.id, ["problem", "draft", "canceled"], {
      ...fields,
      ...result,
      ...(existing.status === "canceled"
        ? { order_uuid: null, cancel_uuid: null, tracking: null, ordered_at: null, synced_at: null }
        : {}),
    })
    return new StepResponse(moved ?? (await store.get(existing.id)))
  } catch (error) {
    throw toMedusaError(error)
  }
})

/** Creates or corrects the draft of a fulfillment's shipment in Furgonetka. Free: nothing is ordered. */
export const prepareFurgonetkaShipmentWorkflow = createWorkflow(
  "prepare-furgonetka-shipment",
  (input: PrepareShipmentInput) => new WorkflowResponse(prepareStep(input))
)
