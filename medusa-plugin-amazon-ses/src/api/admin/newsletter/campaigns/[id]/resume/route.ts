import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { newsletterOf } from "../../../../../utils"

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { campaigns, campaignProblem } = newsletterOf(req)
  if (campaignProblem) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, campaignProblem)
  }
  const campaign = await campaigns.move(req.params.id, ["paused"], { status: "sending", note: null, resumed_at: new Date() })
  if (!campaign) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "This campaign is not paused")
  }
  res.json({ campaign })
}
