import { Modules } from "@medusajs/framework/utils"
import { createStep, createWorkflow, StepResponse, WorkflowResponse } from "@medusajs/framework/workflows-sdk"
import { SES_NEWSLETTER_MODULE } from "../modules/ses-newsletter"
import type SesNewsletterModuleService from "../modules/ses-newsletter/service"

/** The job starts every minute; the rest of it is left for the last e-mails. */
const RUN_MS = 50_000

const sendStep = createStep("send-newsletter-campaigns", async (_: Record<string, never>, { container }) => {
  const { newsletter } = container.resolve<SesNewsletterModuleService>(SES_NEWSLETTER_MODULE)
  const deadline = Date.now() + RUN_MS
  // One run at a time keeps the speed below the limit of the account, on many servers too.
  const sent = await container
    .resolve(Modules.LOCKING)
    .execute("ses-newsletter-send", (signal) => newsletter.run(deadline, signal), { timeout: 2 })
  return new StepResponse({ sent })
})

/** Starts the campaigns whose time has come and sends their next part. */
export const sendNewsletterCampaignsWorkflow = createWorkflow(
  "send-newsletter-campaigns",
  (input: Record<string, never>) => new WorkflowResponse(sendStep(input))
)
