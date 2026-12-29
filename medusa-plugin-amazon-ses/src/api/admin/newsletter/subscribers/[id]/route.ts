import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { newsletterOf } from "../../../../utils"

/** Erases the person for good, for example when they ask for it under the GDPR. */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  await newsletterOf(req).subscribers.erase({ id: req.params.id })
  res.json({ id: req.params.id, object: "ses_newsletter_subscriber", deleted: true })
}
