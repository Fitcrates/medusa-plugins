import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { normalizeLocale } from "../../../../lib/store"
import { moduleOf } from "../../../utils"
import type { ListCampaigns, SaveCampaign } from "../../../validators"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service = moduleOf(req)
  const { limit, offset } = req.validatedQuery as ListCampaigns
  const [campaigns, count] = await service.listAndCountSesNewsletterCampaigns(
    {},
    {
      select: ["id", "subject", "locale", "status", "scheduled_at", "started_at", "finished_at", "note", "created_at"],
      order: { created_at: "DESC" },
      take: limit,
      skip: offset,
    }
  )
  const stats = await service.newsletter.campaigns.stats(campaigns.map((campaign) => campaign.id))
  res.json({ campaigns: campaigns.map((campaign) => ({ ...campaign, stats: stats[campaign.id] ?? null })), count, limit, offset })
}

export async function POST(req: MedusaRequest<SaveCampaign>, res: MedusaResponse) {
  const input = req.validatedBody
  const campaign = await moduleOf(req).createSesNewsletterCampaigns({ ...input, locale: normalizeLocale(input.locale) })
  res.json({ campaign })
}
