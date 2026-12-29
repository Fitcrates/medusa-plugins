import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { createStep, createWorkflow, StepResponse, WorkflowResponse } from "@medusajs/framework/workflows-sdk"
import { describe, FurgonetkaError, toMedusaError } from "../lib/errors"
import { orderShipment, shipments } from "../lib/shipments"
import { FURGONETKA_MODULE } from "../modules/furgonetka"
import type FurgonetkaModuleService from "../modules/furgonetka/service"
import { applyToOrder, isFulfillmentCanceled } from "./apply-tracking"

/** `price_gross` is the price the person agreed to; another one stops the purchase. */
export type OrderShipmentInput = { id: string; price_gross: number }

const orderStep = createStep("order-furgonetka-shipment", async (input: OrderShipmentInput, { container }) => {
  const { core } = container.resolve<FurgonetkaModuleService>(FURGONETKA_MODULE)
  try {
    const shipment = await shipments(core).exclusive(input.id, async (draft) => {
      if (await isFulfillmentCanceled(container, draft.fulfillment_id)) {
        throw new FurgonetkaError("rejected", "This fulfillment is canceled")
      }
      const ordered = await orderShipment(core, draft, input.price_gross)
      // The label is paid for by now, so a failure here must not look like a failed purchase. The job tries again.
      await applyToOrder(container, ordered).catch((error) =>
        container
          .resolve(ContainerRegistrationKeys.LOGGER)
          .warn(`Furgonetka: could not mark order ${ordered.order_id} as shipped: ${describe(error)}`)
      )
      return ordered
    })
    return new StepResponse(shipment)
  } catch (error) {
    throw toMedusaError(error)
  }
})

/** Buys the shipment. Not undone when something after it fails: a label is canceled on purpose or not at all. */
export const orderFurgonetkaShipmentWorkflow = createWorkflow(
  "order-furgonetka-shipment",
  (input: OrderShipmentInput) => new WorkflowResponse(orderStep(input))
)
