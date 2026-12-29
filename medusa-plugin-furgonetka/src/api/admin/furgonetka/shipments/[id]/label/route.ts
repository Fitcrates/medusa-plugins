import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { toMedusaError } from "../../../../../../lib/errors"
import { furgonetka } from "../../../../../utils"

/** The PDF label. It has the customer's address on it, so it is only for the admin and never cached. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service = furgonetka(req)
  const shipment = await service.retrieveFurgonetkaShipment(req.params.id)
  if (!shipment.package_id || !["ordered", "in_transit", "delivered"].includes(shipment.status)) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "This shipment has no label: it is not ordered")
  }
  let label: Buffer | null
  try {
    await service.core.assertOwn(shipment as never)
    label = await service.core.client.label(shipment.package_id, service.core.options.labelFormat)
  } catch (error) {
    throw toMedusaError(error)
  }
  if (!label) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "The carrier is still preparing the label. Try again in a minute")
  }
  res.set({
    "Content-Type": "application/pdf",
    "Content-Disposition": `inline; filename="furgonetka-${shipment.package_id}.pdf"`,
    "Cache-Control": "private, no-store",
  })
  res.send(label)
}
