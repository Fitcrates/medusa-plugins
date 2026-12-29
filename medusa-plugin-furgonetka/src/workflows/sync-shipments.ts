import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { createStep, createWorkflow, StepResponse, WorkflowResponse } from "@medusajs/framework/workflows-sdk"
import type { FurgonetkaCore } from "../lib/core"
import { describe, FurgonetkaError, toMedusaError } from "../lib/errors"
import { adoptOrdered, refreshShipment, settleOrder, shipments, type Shipment } from "../lib/shipments"
import { FURGONETKA_MODULE } from "../modules/furgonetka"
import type FurgonetkaModuleService from "../modules/furgonetka/service"
import { applyToOrder } from "./apply-tracking"

/** Without `id`: every shipment on its way that was not checked for a while. */
export type SyncShipmentsInput = { id?: string }

const BATCH = 50
const CHECK_EVERY_MS = 25 * 60_000

function check(core: FurgonetkaCore, shipment: Shipment): Promise<Shipment> {
  switch (shipment.status) {
    case "draft":
      return adoptOrdered(core, shipment)
    case "ordering":
      return settleOrder(core, shipment)
    case "ordered":
    case "in_transit":
      return refreshShipment(core, shipment)
    default:
      return Promise.resolve(shipment)
  }
}

const syncStep = createStep("sync-furgonetka-shipments", async (input: SyncShipmentsInput, { container }) => {
  const { core } = container.resolve<FurgonetkaModuleService>(FURGONETKA_MODULE)
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const store = shipments(core)

  const run = async () => {
    const due = input.id ? [await store.get(input.id)] : await store.due(BATCH, new Date(Date.now() - CHECK_EVERY_MS))
    let checked = 0
    for (const entry of due) {
      try {
        const fresh = await check(core, entry)
        await applyToOrder(container, fresh).catch(async (error) => {
          // A delivered shipment is not checked any more, so keep it on its way until Medusa knows too.
          await store.move(fresh.id, ["delivered"], { status: "in_transit" })
          throw error
        })
        checked++
      } catch (error) {
        if (input.id) {
          throw error
        }
        logger.warn(`Furgonetka: could not check shipment ${entry.id}: ${describe(error)}`)
        // The rest would fail the same way.
        if (error instanceof FurgonetkaError && ["not_connected", "unauthorized", "rate_limited"].includes(error.code)) {
          break
        }
      }
    }
    return checked
  }

  try {
    // One run at a time, so an order is never marked as shipped twice.
    const checked = await container
      .resolve(Modules.LOCKING)
      .execute("furgonetka-sync", run, { timeout: input.id ? 30 : 5 })
    return new StepResponse({ checked })
  } catch (error) {
    throw toMedusaError(error)
  }
})

/** Reads the state of shipments and marks their orders as shipped and delivered. */
export const syncFurgonetkaShipmentsWorkflow = createWorkflow(
  "sync-furgonetka-shipments",
  (input: SyncShipmentsInput) => new WorkflowResponse(syncStep(input))
)
