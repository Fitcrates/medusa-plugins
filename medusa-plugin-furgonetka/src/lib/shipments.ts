import { randomUUID } from "node:crypto"
import { setTimeout as sleep } from "node:timers/promises"
import type { Knex } from "@medusajs/framework/mikro-orm/knex"
import type { RemotePackage } from "./client"
import type { FurgonetkaCore } from "./core"
import { describe, FurgonetkaError, type Issue } from "./errors"
import type { Parcel } from "./options"
import type { Delivery } from "./services"

const TABLE = "furgonetka_shipment"
/** How long a person waits in front of the screen; the job finishes what takes longer. */
const PATIENCE_MS = 20_000

export type ShipmentStatus =
  | "problem"
  | "draft"
  | "ordering"
  | "ordered"
  | "in_transit"
  | "delivered"
  | "returned"
  | "canceled"

export type Tracking = { number: string; url: string | null; state: string | null; description: string | null }

export type Shipment = {
  id: string
  fulfillment_id: string
  order_id: string
  environment: string
  status: ShipmentStatus
  service: string
  service_id: number | null
  delivery: Delivery
  point_id: string | null
  parcels: Parcel[]
  estimated: boolean
  contents: string | null
  cod_amount: number | null
  package_id: string | null
  order_uuid: string | null
  cancel_uuid: string | null
  price_gross: number | null
  price_net: number | null
  price_info: string | null
  tracking: Tracking[] | null
  error: string | null
  issues: Issue[] | null
  ordered_at: Date | null
  synced_at: Date | null
}

const encode = (values: Partial<Shipment>) =>
  Object.fromEntries(
    // Without this the driver would write a list as a Postgres array instead of JSON.
    Object.entries(values).map(([key, value]) => [
      key,
      ["parcels", "tracking", "issues"].includes(key) && value ? JSON.stringify(value) : value,
    ])
  )

export class ShipmentStore {
  constructor(private readonly db: () => Knex) {}

  async find(where: Partial<Pick<Shipment, "id" | "fulfillment_id">>): Promise<Shipment | null> {
    return (await this.db()(TABLE).where(where).whereNull("deleted_at").first()) ?? null
  }

  async get(id: string): Promise<Shipment> {
    const row = await this.find({ id })
    if (!row) {
      throw new FurgonetkaError("not_found", `There is no Furgonetka shipment ${id}`)
    }
    return row
  }

  /**
   * Changes a shipment only when its status is still one of `from`. Two people, or a person
   * and the job, can't both take the same step.
   */
  async move(id: string, from: ShipmentStatus[], values: Partial<Shipment>): Promise<Shipment | null> {
    const [row] = await this.db()(TABLE)
      .where({ id })
      .whereIn("status", from)
      .update({ ...encode(values), updated_at: new Date() })
      .returning("*")
    return row ?? null
  }

  /** Drafts are checked for two weeks, as somebody may order them in the Furgonetka panel. */
  async due(limit: number, checkedBefore: Date): Promise<Shipment[]> {
    return this.db()(TABLE)
      .where((query) =>
        query
          .whereIn("status", ["ordering", "ordered", "in_transit"])
          .orWhere((drafts) =>
            drafts.where({ status: "draft" }).where("created_at", ">", new Date(Date.now() - 14 * 24 * 3600_000))
          )
      )
      .whereNull("deleted_at")
      .where((query) => query.whereNull("synced_at").orWhere("synced_at", "<", checkedBefore))
      .orderByRaw("synced_at asc nulls first")
      .limit(limit)
  }
}

export const shipments = (core: FurgonetkaCore) => new ShipmentStore(core.db)

const PAID_STATES = ["ordered", "tracking"]

/** A draft ordered in the Furgonetka panel is paid for, so it is taken over instead of bought again. */
export async function adoptOrdered(core: FurgonetkaCore, draft: Shipment): Promise<Shipment> {
  const store = shipments(core)
  const remote = await core.client.package(draft.package_id!)
  if (!PAID_STATES.includes(remote.state)) {
    return (await store.move(draft.id, ["draft"], { synced_at: new Date() })) ?? store.get(draft.id)
  }
  const ordered = await store.move(draft.id, ["draft"], { status: "ordered", ordered_at: new Date(), error: null, issues: null })
  return refreshShipment(core, ordered ?? (await store.get(draft.id)))
}

/** Orders a prepared shipment, which costs money. `acceptedPrice` is what the person saw. */
export async function orderShipment(core: FurgonetkaCore, id: string, acceptedPrice: number): Promise<Shipment> {
  const store = shipments(core)
  const draft = await store.get(id)
  if (draft.status !== "draft" || !draft.package_id) {
    throw new FurgonetkaError("rejected", "Only a prepared shipment can be ordered")
  }

  const { price, state } = await core.client.package(draft.package_id)
  if (PAID_STATES.includes(state)) {
    return adoptOrdered(core, draft)
  }
  if (state !== "waiting") {
    throw new FurgonetkaError("rejected", `This shipment is already "${state}" in Furgonetka`)
  }
  if (price && price.gross !== draft.price_gross) {
    await store.move(id, ["draft"], { price_gross: price.gross, price_net: price.net, price_info: price.info })
  }
  const current = price?.gross ?? draft.price_gross
  if (current === null || Math.abs(current - acceptedPrice) > 0.005) {
    throw new FurgonetkaError("rejected", `The price is now ${current ?? "unknown"} PLN. Check it and order again`)
  }

  const uuid = draft.order_uuid ?? randomUUID()
  const claimed = await store.move(id, ["draft"], { status: "ordering", order_uuid: uuid, error: null, issues: null })
  if (!claimed) {
    throw new FurgonetkaError("rejected", "Somebody else is ordering this shipment right now")
  }
  try {
    await core.client.order(uuid, draft.package_id, core.options.labelFormat)
  } catch (error) {
    if (!(error instanceof FurgonetkaError) || error.code === "unknown_outcome") {
      // It may have worked. The status stays "ordering" until Furgonetka tells.
      return claimed
    }
    await store.move(id, ["ordering"], {
      status: "draft",
      order_uuid: null,
      error: describe(error),
      issues: error.issues,
    })
    throw error
  }
  return settleOrder(core, claimed, PATIENCE_MS)
}

/** Finds out how an order ended. Returns it unchanged when Furgonetka is still working on it. */
export async function settleOrder(core: FurgonetkaCore, shipment: Shipment, patience = 0): Promise<Shipment> {
  const store = shipments(core)
  const deadline = Date.now() + patience
  let pause = 700

  for (;;) {
    const result = await core.client.orderStatus(shipment.order_uuid!).catch((error) => {
      if (error instanceof FurgonetkaError && ["unknown_outcome", "rate_limited"].includes(error.code)) {
        return null
      }
      if (error instanceof FurgonetkaError && error.code === "not_found") {
        return "unknown" as const
      }
      throw error
    })

    if (result === "unknown") {
      // The command never arrived. The same UUID is kept: should it turn up after all, it is still one purchase.
      return (
        (await store.move(shipment.id, ["ordering"], {
          status: "draft",
          error: "Furgonetka did not receive the order. Order it again",
        })) ?? store.get(shipment.id)
      )
    }
    if (result?.status === "successful" && result.packageIds.includes(shipment.package_id!)) {
      const ordered = await store.move(shipment.id, ["ordering"], { status: "ordered", ordered_at: new Date() })
      return refreshShipment(core, ordered ?? (await store.get(shipment.id))).catch(() => store.get(shipment.id))
    }
    if (result && result.status !== "pending") {
      return (
        (await store.move(shipment.id, ["ordering"], {
          status: "draft",
          order_uuid: null,
          error: result.issues.map((issue) => issue.message).join("; ") || "Furgonetka could not order this shipment",
          issues: result.issues,
        })) ?? store.get(shipment.id)
      )
    }
    if (Date.now() + pause > deadline) {
      return store.get(shipment.id)
    }
    await sleep(pause)
    pause = Math.min(pause * 1.5, 3000)
  }
}

/** One shipment can have many parcels: it is delivered when all of them are. */
export function statusOf(remote: RemotePackage, current: ShipmentStatus): ShipmentStatus {
  const states = remote.parcels.map((parcel) => parcel.state)
  if (remote.state === "cancelled" || (states.length && states.every((state) => state === "canceled"))) {
    return "canceled"
  }
  if (states.length && states.every((state) => state === "delivered")) {
    return "delivered"
  }
  if (states.some((state) => state === "returned")) {
    return "returned"
  }
  // "sent" only means that the label exists. The carrier has the parcel from "collected" on.
  return states.some((state) => ["collected", "transit", "delivered"].includes(state ?? "")) ? "in_transit" : current
}

export async function refreshShipment(core: FurgonetkaCore, shipment: Shipment): Promise<Shipment> {
  const store = shipments(core)
  const remote = await core.client.package(shipment.package_id!)
  const tracking = remote.parcels
    .filter((parcel) => parcel.number)
    .map((parcel) => ({
      number: parcel.number!,
      url: parcel.url,
      state: parcel.state,
      description: parcel.description,
    }))
  return (
    (await store.move(shipment.id, ["ordered", "in_transit"], {
      status: statusOf(remote, shipment.status),
      synced_at: new Date(),
      error: null,
      ...(tracking.length ? { tracking } : {}),
    })) ?? store.get(shipment.id)
  )
}

/** Cancels what can still be canceled: a draft for free, an ordered shipment until the carrier has it. */
export async function cancelShipment(core: FurgonetkaCore, shipment: Shipment): Promise<Shipment> {
  const store = shipments(core)
  const { id, status, package_id } = shipment
  if (status === "canceled") {
    return shipment
  }
  if (status === "ordering") {
    throw new FurgonetkaError("rejected", "This shipment is being ordered right now. Try again in a minute")
  }
  if (status === "problem" || status === "draft") {
    const canceled = await store.move(id, ["problem", "draft"], { status: "canceled", error: null, issues: null })
    if (canceled && package_id) {
      // A draft left in the Furgonetka panel costs nothing, so a failure here is not worth stopping for.
      await core.client.deletePackage(package_id).catch(() => undefined)
    }
    return canceled ?? store.get(id)
  }
  if (status !== "ordered") {
    throw new FurgonetkaError("rejected", "The carrier already has this parcel, so it can't be canceled")
  }

  const uuid = shipment.cancel_uuid ?? randomUUID()
  if (!shipment.cancel_uuid) {
    await store.move(id, ["ordered"], { cancel_uuid: uuid })
    try {
      await core.client.cancel(uuid, package_id!)
    } catch (error) {
      if (!(error instanceof FurgonetkaError) || error.code !== "unknown_outcome") {
        await store.move(id, ["ordered"], { cancel_uuid: null })
        throw error
      }
    }
  }
  const deadline = Date.now() + PATIENCE_MS
  while (Date.now() < deadline) {
    await sleep(700)
    const result = await core.client.cancelStatus(uuid).catch((error) => {
      if (error instanceof FurgonetkaError && error.code === "not_found") {
        return "unknown" as const
      }
      return null
    })
    if (result === "unknown") {
      await store.move(id, ["ordered"], { cancel_uuid: null })
      throw new FurgonetkaError("rejected", "Furgonetka did not receive the cancellation. Try again")
    }
    if (result?.status === "successful" && result.packageIds.includes(package_id!)) {
      return (await store.move(id, ["ordered"], { status: "canceled", error: null })) ?? store.get(id)
    }
    if (result && result.status !== "pending") {
      await store.move(id, ["ordered"], { cancel_uuid: null })
      throw new FurgonetkaError("rejected", "The carrier refused to cancel this shipment", result.issues)
    }
  }
  throw new FurgonetkaError("unknown_outcome", "Furgonetka is still canceling this shipment. Try again in a minute")
}

export async function cancelByFulfillment(core: FurgonetkaCore, fulfillmentId: string): Promise<void> {
  const shipment = await shipments(core).find({ fulfillment_id: fulfillmentId })
  if (shipment) {
    await cancelShipment(core, shipment)
  }
}
