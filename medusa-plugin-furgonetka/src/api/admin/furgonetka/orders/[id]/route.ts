import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { CARRIERS, toFulfillmentOptions } from "../../../../../lib/services"
import { furgonetka } from "../../../../utils"

/** Everything the panel on the order page shows. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service = furgonetka(req)
  const { core } = service
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    filters: { id: req.params.id },
    fields: ["id", "fulfillments.id", "fulfillments.canceled_at", "fulfillments.shipped_at", "fulfillments.data"],
  })
  const shipments = await service.listFurgonetkaShipments(
    { order_id: req.params.id },
    { order: { created_at: "ASC" }, take: 50 }
  )
  // A label that outlived its fulfillment stays in sight until it is canceled.
  const alive = new Set(
    shipments.filter((entry) => ["ordering", "ordered", "in_transit"].includes(entry.status)).map((entry) => entry.fulfillment_id)
  )
  const fulfillments = ((data[0]?.fulfillments ?? []) as unknown as {
    id: string
    canceled_at: string | null
    shipped_at: string | null
    data: Record<string, unknown> | null
  }[]).filter((entry) => entry && (!entry.canceled_at || alive.has(entry.id)))
  const services = core.enabled ? await core.servicesIfConnected().catch(() => null) : null
  res.json({
    enabled: core.enabled,
    connected: core.enabled && (await core.status()).connected,
    cod: core.enabled && Boolean(core.options.cod),
    fulfillments: fulfillments.map((entry) => ({
      id: entry.id,
      shipped: Boolean(entry.shipped_at),
      canceled: Boolean(entry.canceled_at),
      ours: Boolean(entry.data?.furgonetka_fulfillment_id),
    })),
    // While something is going on, the row still tells how it was before.
    shipments: shipments.map(({ busy_token, busy_until, ...entry }) => ({
      ...entry,
      busy: Boolean(busy_token && busy_until && new Date(busy_until) > new Date()),
    })),
    choices: toFulfillmentOptions(services).map(({ id, name, service: code, delivery, service_id }) => ({
      id,
      name,
      service: code,
      delivery,
      service_id: service_id ?? null,
    })),
    carriers: Object.fromEntries(Object.entries(CARRIERS).map(([code, carrier]) => [code, carrier.name])),
  })
}
