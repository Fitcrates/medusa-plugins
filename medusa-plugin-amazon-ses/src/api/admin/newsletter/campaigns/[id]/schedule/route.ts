import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { newsletterOf } from "../../../../../utils"
import type { Schedule } from "../../../../../validators"

/** Without a date it goes out within a minute. */
export async function POST(req: MedusaRequest<Schedule>, res: MedusaResponse) {
  const { campaigns, subscribers, campaignProblem } = newsletterOf(req)
  const { subject, content, locale } = await campaigns.get(req.params.id)
  const refuse = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message)
  if (campaignProblem) {
    throw refuse(campaignProblem)
  }
  if (!subject.trim() || !content.trim()) {
    throw refuse("The campaign needs a subject and content")
  }
  const { scheduled_at = new Date() } = req.validatedBody
  if (scheduled_at.getTime() < Date.now() - 5 * 60_000) {
    throw refuse("This date is in the past")
  }
  if (!(await subscribers.audience(locale))) {
    throw refuse("There is nobody to send it to")
  }
  const campaign = await campaigns.move(req.params.id, ["draft"], { status: "scheduled", scheduled_at })
  if (!campaign) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "Only a draft can be sent")
  }
  res.json({ campaign })
}
