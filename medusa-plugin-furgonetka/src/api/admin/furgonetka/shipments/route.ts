import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { prepareFurgonetkaShipmentWorkflow } from "../../../../workflows/prepare-shipment"
import type { PrepareShipment } from "../../../validators"

/** Creates the draft of a fulfillment's shipment, or changes it. Nothing is ordered. */
export async function POST(req: MedusaRequest<PrepareShipment>, res: MedusaResponse) {
  const { result } = await prepareFurgonetkaShipmentWorkflow(req.scope).run({ input: req.validatedBody })
  res.json({ shipment: result })
}
