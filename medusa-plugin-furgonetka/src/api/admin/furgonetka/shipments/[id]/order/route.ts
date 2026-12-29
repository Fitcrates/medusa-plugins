import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { orderFurgonetkaShipmentWorkflow } from "../../../../../../workflows/order-shipment"
import type { OrderShipment } from "../../../../../validators"

/** Orders the shipment at the price the person saw. This costs money. */
export async function POST(req: MedusaRequest<OrderShipment>, res: MedusaResponse) {
  const { result } = await orderFurgonetkaShipmentWorkflow(req.scope).run({
    input: { id: req.params.id, price_gross: req.validatedBody.price_gross },
  })
  res.json({ shipment: result })
}
