import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { syncFurgonetkaShipmentsWorkflow } from "../../../../../../workflows/sync-shipments"
import { furgonetka } from "../../../../../utils"

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  await syncFurgonetkaShipmentsWorkflow(req.scope).run({ input: { id: req.params.id } })
  res.json({ shipment: await furgonetka(req).retrieveFurgonetkaShipment(req.params.id) })
}
