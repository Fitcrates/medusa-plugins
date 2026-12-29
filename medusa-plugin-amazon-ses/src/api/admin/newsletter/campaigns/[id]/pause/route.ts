import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { newsletterOf } from "../../../../../utils"

/** Stops a campaign: one that waits for its time becomes a draft again. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { campaigns } = newsletterOf(req)
  const campaign =
    (await campaigns.move(req.params.id, ["scheduled"], { status: "draft", scheduled_at: null })) ??
    (await campaigns.move(req.params.id, ["sending"], { status: "paused", note: null }))
  if (!campaign) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "This campaign is not being sent")
  }
  res.json({ campaign })
}
