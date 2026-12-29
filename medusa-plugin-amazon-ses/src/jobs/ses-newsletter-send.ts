import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { SES_NEWSLETTER_MODULE } from "../modules/ses-newsletter"
import type SesNewsletterModuleService from "../modules/ses-newsletter/service"
import { sendNewsletterCampaignsWorkflow } from "../workflows/send-campaigns"

export default async function sesNewsletterSendJob(container: MedusaContainer) {
  const service = container.resolve<SesNewsletterModuleService>(SES_NEWSLETTER_MODULE)
  if (!service.newsletter.enabled) {
    return
  }
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  // First, because somebody waits for these at this moment.
  await service.newsletter
    .sendWaitingConfirmations(Date.now() + 20_000)
    .catch((error) => logger.error(`Newsletter: confirmations were not sent: ${error.message}`))
  const [waiting] = await service.listSesNewsletterCampaigns({ status: ["scheduled", "sending"] }, { take: 1, select: ["id"] })
  if (!waiting) {
    return
  }
  try {
    await sendNewsletterCampaignsWorkflow(container).run({ input: {} })
  } catch (error) {
    const { message } = error as Error
    // Another server is sending right now.
    if (!/lock/i.test(message)) {
      logger.error(`Newsletter: sending stopped: ${message}`)
    }
  }
}

export const config = { name: "ses-newsletter-send", schedule: "* * * * *" }
