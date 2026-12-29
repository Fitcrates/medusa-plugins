import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { moduleOf } from "../../../../../utils"

/** A new draft with the same content. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const service = moduleOf(req)
  const { subject, preheader, format, content, locale } = await service.newsletter.campaigns.get(req.params.id)
  res.json({ campaign: await service.createSesNewsletterCampaigns({ subject, preheader, format, content, locale }) })
}
