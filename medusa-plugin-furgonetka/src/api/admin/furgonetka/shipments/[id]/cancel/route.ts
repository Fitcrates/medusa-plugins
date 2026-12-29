import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { cancelFurgonetkaShipmentWorkflow } from "../../../../../../workflows/cancel-shipment"

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { result } = await cancelFurgonetkaShipmentWorkflow(req.scope).run({ input: { id: req.params.id } })
  res.json({ shipment: result })
}
