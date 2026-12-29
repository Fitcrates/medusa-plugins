import { createStep, createWorkflow, StepResponse, WorkflowResponse } from "@medusajs/framework/workflows-sdk"
import { toMedusaError } from "../lib/errors"
import { cancelShipment, shipments } from "../lib/shipments"
import { FURGONETKA_MODULE } from "../modules/furgonetka"
import type FurgonetkaModuleService from "../modules/furgonetka/service"

const cancelStep = createStep("cancel-furgonetka-shipment", async (input: { id: string }, { container }) => {
  const { core } = container.resolve<FurgonetkaModuleService>(FURGONETKA_MODULE)
  try {
    return new StepResponse(await shipments(core).exclusive(input.id, (shipment) => cancelShipment(core, shipment)))
  } catch (error) {
    throw toMedusaError(error)
  }
})

/** Cancels the shipment in Furgonetka and leaves the fulfillment, so a corrected one can be prepared. */
export const cancelFurgonetkaShipmentWorkflow = createWorkflow(
  "cancel-furgonetka-shipment",
  (input: { id: string }) => new WorkflowResponse(cancelStep(input))
)
