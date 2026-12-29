import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { normalizeLocale } from "../../../../../lib/store"
import { newsletterOf } from "../../../../utils"
import type { SaveCampaign } from "../../../../validators"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { campaigns, subscribers } = newsletterOf(req)
  const campaign = await campaigns.get(req.params.id)
  const stats = await campaigns.stats([campaign.id])
  res.json({ campaign: { ...campaign, stats: stats[campaign.id] ?? null, audience: await subscribers.audience(campaign.locale) } })
}

export async function POST(req: MedusaRequest<SaveCampaign>, res: MedusaResponse) {
  const input = req.validatedBody
  const campaign = await newsletterOf(req).campaigns.move(req.params.id, ["draft"], {
    ...input,
    locale: normalizeLocale(input.locale),
  })
  if (!campaign) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "Only a draft can be changed")
  }
  res.json({ campaign })
}

export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const { campaigns } = newsletterOf(req)
  const { status } = await campaigns.get(req.params.id)
  if (status === "sending") {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "Pause the campaign before you delete it")
  }
  await campaigns.remove(req.params.id)
  res.json({ id: req.params.id, object: "ses_newsletter_campaign", deleted: true })
}
