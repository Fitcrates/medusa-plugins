import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { personalize, renderCampaign } from "../../../../lib/emails"
import { newsletterOf } from "../../../utils"
import type { Preview } from "../../../validators"

export async function POST(req: MedusaRequest<Preview>, res: MedusaResponse) {
  const { options } = newsletterOf(req)
  const { locale, ...content } = req.validatedBody
  res.json(personalize(renderCampaign(content, options, locale), "#"))
}
