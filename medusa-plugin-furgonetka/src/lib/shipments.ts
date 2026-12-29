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
/** Longer than any action takes. Only matters after a crash. */
const LEASE_MS = 5 * 60_000
/** How long a person waits for somebody else's action to end. */
const QUEUE_MS = 5000
/** After that a command that Furgonetka doesn't know has surely been lost, not delayed. */
const COMMAND_LIFETIME_MS = 5 * 60_000
const DAY_MS = 24 * 3600_000
/** A carrier that refused for so long will not change its mind. */
const CANCEL_TRIES_MS = 3 * DAY_MS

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
  company_id: string | null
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
  order_sent_at: Date | null
  cancel_uuid: string | null
  cancel_requested_at: Date | null
  price_gross: number | null
  price_net: number | null
  price_info: string | null
  tracking: Tracking[] | null
  error: string | null
  issues: Issue[] | null
  ordered_at: Date | null
  synced_at: Date | null
  applied_status: ShipmentStatus | null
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

  /** For a new row, so nobody sees it as an abandoned one before its maker gets to work. */
  reserve(): { busy_token: string; busy_until: Date } {
    return { busy_token: randomUUID(), busy_until: new Date(Date.now() + LEASE_MS) }
  }

  /**
   * Gives one action the shipment for itself: preparing, buying, canceling and checking talk to Furgonetka
   * for many seconds, and each decides on what it read at the start. A row in the database, not a lock of
   * Medusa, because the fulfillment provider can't reach the locking module. A `ticket` from `reserve`
   * lets in the one who made the row.
   */
  async exclusive<T>(
    id: string,
    action: (shipment: Shipment) => Promise<T>,
    patience = QUEUE_MS,
    ticket: string | null = null
  ): Promise<T> {
    const busy_token = randomUUID()
    const deadline = Date.now() + patience
    let row: Shipment | undefined
    for (;;) {
      ;[row] = await this.db()(TABLE)
        .where({ id })
        .whereNull("deleted_at")
        .where((query) => {
          query.whereNull("busy_until").orWhere("busy_until", "<", new Date())
          if (ticket) {
            query.orWhere("busy_token", ticket)
          }
        })
        .update({ busy_token, busy_until: new Date(Date.now() + LEASE_MS) })
        .returning("*")
      if (row) {
        break
      }
      await this.get(id)
      if (Date.now() >= deadline) {
        throw new FurgonetkaError("rejected", "Another action on this shipment is not finished yet. Try again in a minute")
      }
      await sleep(500)
    }
    try {
      return await action(row)
    } finally {
      await this.db()(TABLE).where({ id, busy_token }).update({ busy_token: null, busy_until: null })
    }
  }

  /** Written before the check, so one that always fails goes to the end of the line. */
  async touch(id: string): Promise<void> {
    await this.db()(TABLE).where({ id }).update({ synced_at: new Date() })
  }

  async requestCancel(id: string): Promise<void> {
    await this.db()(TABLE)
      .where({ id })
      .whereNull("cancel_requested_at")
      .whereIn("status", ["problem", "draft", "ordering", "ordered"])
      .update({ cancel_requested_at: new Date(), updated_at: new Date() })
  }

  /**
   * What the job looks at, only from the account that is connected now. Drafts are checked for two weeks,
   * as somebody may order them in the Furgonetka panel. A delivered shipment stays until Medusa knows.
   */
  async due(limit: number, checkedBefore: Date, home: { environment: string; company_id: string | null }): Promise<Shipment[]> {
    const recently = new Date(Date.now() - 14 * DAY_MS)
    return this.db()(TABLE)
      .where((query) =>
        query
          .whereIn("status", ["ordering", "ordered", "in_transit"])
          .orWhere((drafts) =>
            drafts.whereIn("status", ["draft", "problem"]).whereNotNull("package_id").where("created_at", ">", recently)
          )
          .orWhere((delivered) =>
            delivered
              .where({ status: "delivered" })
              .whereRaw("applied_status is distinct from 'delivered'")
              .where("updated_at", ">", recently)
          )
      )
      .where({ environment: home.environment })
      .where((query) => {
        void query.whereNull("company_id")
        void (home.company_id ? query.orWhere({ company_id: home.company_id }) : query.orWhereNotNull("company_id"))
      })
      .whereNull("deleted_at")
      .where((query) =>
        query.whereNull("synced_at").orWhere("synced_at", "<", checkedBefore).orWhere({ status: "ordering" })
      )
      .orderByRaw("synced_at asc nulls first")
      .limit(limit)
  }
}

export const shipments = (core: FurgonetkaCore) => new ShipmentStore(core.db)

const PAID_STATES = ["ordered", "tracking"]
export const isPaid = (remote: RemotePackage | null) => Boolean(remote && PAID_STATES.includes(remote.state))

/* The functions below expect that the caller holds the shipment, see `exclusive`. */

/** `null` when somebody has deleted the package in the Furgonetka panel. */
export const readPackageOf = (core: FurgonetkaCore, shipment: Shipment): Promise<RemotePackage | null> =>
  core.client.package(shipment.package_id!).catch((error) => {
    if (error instanceof FurgonetkaError && error.code === "not_found") {
      return null
    }
    throw error
  })

/** For a package that is paid for in Furgonetka, whoever ordered it: taken over instead of bought again. */
export async function adopt(core: FurgonetkaCore, shipment: Shipment): Promise<Shipment> {
  const store = shipments(core)
  const ordered = await store.move(shipment.id, ["problem", "draft", "ordering"], {
    status: "ordered",
    ordered_at: new Date(),
    error: null,
    issues: null,
  })
  return refreshShipment(core, ordered ?? (await store.get(shipment.id)))
}

/** Looks whether a draft was ordered or deleted in the Furgonetka panel. */
async function checkDraft(core: FurgonetkaCore, draft: Shipment): Promise<Shipment> {
  const store = shipments(core)
  const remote = await readPackageOf(core, draft)
  if (isPaid(remote)) {
    return adopt(core, draft)
  }
  if (!remote) {
    return (
      (await store.move(draft.id, ["problem", "draft"], {
        status: "problem",
        package_id: null,
        price_gross: null,
        price_net: null,
        error: "This shipment was deleted in the Furgonetka panel. Save it again",
      })) ?? store.get(draft.id)
    )
  }
  return draft
}

/** Orders a prepared shipment, which costs money. `acceptedPrice` is what the person saw. */
export async function orderShipment(core: FurgonetkaCore, draft: Shipment, acceptedPrice: number): Promise<Shipment> {
  const store = shipments(core)
  const { id } = draft
  if (draft.status !== "draft" || !draft.package_id) {
    throw new FurgonetkaError("rejected", "Only a prepared shipment can be ordered")
  }
  if (draft.cancel_requested_at) {
    throw new FurgonetkaError("rejected", "This fulfillment is canceled")
  }
  await core.assertOwn(draft)

  const remote = await readPackageOf(core, draft)
  if (!remote || isPaid(remote)) {
    const checked = await checkDraft(core, draft)
    if (checked.status === "problem") {
      throw new FurgonetkaError("rejected", checked.error!)
    }
    return checked
  }
  const { price, state } = remote
  if (state !== "waiting") {
    throw new FurgonetkaError("rejected", `This shipment is already "${state}" in Furgonetka`)
  }
  // Only a price read just now counts. The stored one may be out of date.
  if (!price) {
    throw new FurgonetkaError("unknown_outcome", "Furgonetka gave no price, so nothing was ordered. Try again in a moment")
  }
  if (price.gross !== draft.price_gross) {
    await store.move(id, ["draft"], { price_gross: price.gross, price_net: price.net, price_info: price.info })
  }
  if (Math.abs(price.gross - acceptedPrice) > 0.005) {
    throw new FurgonetkaError("rejected", `The price is now ${price.gross} PLN. Check it and order again`)
  }

  const uuid = draft.order_uuid ?? randomUUID()
  const claimed = await store.move(id, ["draft"], {
    status: "ordering",
    order_uuid: uuid,
    order_sent_at: new Date(),
    error: null,
    issues: null,
  })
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

    // For a while the command may still be on its way, so nobody may change or cancel the shipment yet.
    const lost = result === "unknown" && Date.now() - (shipment.order_sent_at?.getTime() ?? 0) > COMMAND_LIFETIME_MS
    if (lost) {
      if (isPaid(await readPackageOf(core, shipment))) {
        return adopt(core, shipment)
      }
      // The same UUID is kept: should the command turn up after all, it is still one purchase.
      return (
        (await store.move(shipment.id, ["ordering"], {
          status: "draft",
          error: "Furgonetka did not receive the order. Order it again",
        })) ?? store.get(shipment.id)
      )
    }
    const answer = result === "unknown" ? null : result
    if (answer?.status === "successful" && answer.packageIds.includes(shipment.package_id!)) {
      const ordered = await store.move(shipment.id, ["ordering"], { status: "ordered", ordered_at: new Date() })
      return refreshShipment(core, ordered ?? (await store.get(shipment.id))).catch(() => store.get(shipment.id))
    }
    if (answer && answer.status !== "pending") {
      return (
        (await store.move(shipment.id, ["ordering"], {
          status: "draft",
          order_uuid: null,
          error: answer.issues.map((issue) => issue.message).join("; ") || "Furgonetka could not order this shipment",
          issues: answer.issues,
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
  const foreign = await core.foreign(shipment)
  if (foreign) {
    // Nothing to pay for: a draft, or a label that was never real.
    if (["problem", "draft"].includes(status) || ["demo", "sandbox"].includes(shipment.environment)) {
      return (await store.move(id, ["problem", "draft", "ordering", "ordered"], { status: "canceled", error: null, issues: null })) ?? store.get(id)
    }
    throw new FurgonetkaError("rejected", `${foreign}. Cancel the label in the Furgonetka panel`)
  }
  if (status === "ordering") {
    throw new FurgonetkaError("rejected", "This shipment is being ordered right now. Try again in a minute")
  }
  if (status === "problem" || status === "draft") {
    // Somebody may have paid for it in the Furgonetka panel, so it counts as canceled only once it is gone there.
    const remote = package_id ? await readPackageOf(core, shipment) : null
    if (isPaid(remote)) {
      return cancelShipment(core, await adopt(core, shipment))
    }
    if (remote && remote.state !== "cancelled") {
      await core.client.deletePackage(package_id!).catch((error) => {
        if (!(error instanceof FurgonetkaError) || error.code !== "not_found") {
          throw error
        }
      })
    }
    return (await store.move(id, ["problem", "draft"], { status: "canceled", error: null, issues: null })) ?? store.get(id)
  }
  if (status !== "ordered") {
    throw new FurgonetkaError("rejected", "The carrier already has this parcel, so it can't be canceled")
  }

  /** A label already canceled in the Furgonetka panel is refused too, and that is no failure. */
  const refused = async (error: FurgonetkaError): Promise<Shipment> => {
    const row = await store.move(id, ["ordered"], { cancel_uuid: null })
    const seen = row && (await refreshShipment(core, row).catch(() => null))
    if (seen?.status === "canceled") {
      return seen
    }
    throw error
  }

  const uuid = shipment.cancel_uuid ?? randomUUID()
  if (!shipment.cancel_uuid) {
    await store.move(id, ["ordered"], { cancel_uuid: uuid })
    try {
      await core.client.cancel(uuid, package_id!)
    } catch (error) {
      if (!(error instanceof FurgonetkaError)) {
        throw error
      }
      if (error.code !== "unknown_outcome") {
        return refused(error)
      }
    }
  }
  const deadline = Date.now() + PATIENCE_MS
  let lost = false
  while (Date.now() < deadline) {
    await sleep(700)
    const result = await core.client.cancelStatus(uuid).catch((error) => {
      if (error instanceof FurgonetkaError && error.code === "not_found") {
        return "unknown" as const
      }
      return null
    })
    // Right after sending it the command may still be on its way.
    lost = result === "unknown"
    if (result === "unknown") {
      continue
    }
    if (result?.status === "successful" && result.packageIds.includes(package_id!)) {
      return (await store.move(id, ["ordered"], { status: "canceled", error: null })) ?? store.get(id)
    }
    if (result && result.status !== "pending") {
      return refused(new FurgonetkaError("rejected", "The carrier refused to cancel this shipment", result.issues))
    }
  }
  if (lost) {
    return refused(new FurgonetkaError("rejected", "Furgonetka did not receive the cancellation. Try again"))
  }
  throw new FurgonetkaError("unknown_outcome", "Furgonetka is still canceling this shipment. Try again in a minute")
}

/** Finds out what happened to a shipment, and cancels one whose fulfillment is canceled. */
export async function checkShipment(core: FurgonetkaCore, shipment: Shipment): Promise<Shipment> {
  await core.assertOwn(shipment)
  let fresh = shipment
  if (["problem", "draft"].includes(shipment.status) && shipment.package_id) {
    fresh = await checkDraft(core, shipment)
  } else if (shipment.status === "ordering") {
    fresh = await settleOrder(core, shipment)
  } else if (["ordered", "in_transit"].includes(shipment.status)) {
    fresh = await refreshShipment(core, shipment)
  }
  const wanted = fresh.cancel_requested_at && Date.now() - fresh.cancel_requested_at.getTime() < CANCEL_TRIES_MS
  if (!wanted || !["problem", "draft", "ordered"].includes(fresh.status)) {
    return fresh
  }
  try {
    return await cancelShipment(core, fresh)
  } catch (error) {
    // Seen on the order page, where a person can decide what to do with a label nobody needs.
    await shipments(core).move(fresh.id, ["problem", "draft", "ordered"], { error: describe(error) })
    throw error
  }
}

/** Runs when Medusa cancels a fulfillment of this provider. An error here stops the canceling in Medusa too. */
export async function cancelByFulfillment(core: FurgonetkaCore, fulfillmentId: string): Promise<void> {
  const store = shipments(core)
  const found = await store.find({ fulfillment_id: fulfillmentId })
  if (!found || found.status === "canceled") {
    return
  }
  await store.exclusive(found.id, async (shipment) => {
    try {
      await cancelShipment(core, shipment)
    } catch (error) {
      const { status } = await store.get(shipment.id)
      if (status !== "problem" && status !== "draft") {
        throw error
      }
      // Free so far, so a break at Furgonetka must not stop the shop. The job finishes it.
      await store.requestCancel(shipment.id)
    }
  })
}
