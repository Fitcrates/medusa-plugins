import type { MedusaContainer } from "@medusajs/framework/types"
import { SES_NEWSLETTER_MODULE } from "../modules/ses-newsletter"
import type SesNewsletterModuleService from "../modules/ses-newsletter/service"

/** Forgets addresses that were never confirmed. */
export default async function sesNewsletterCleanupJob(container: MedusaContainer) {
  await container.resolve<SesNewsletterModuleService>(SES_NEWSLETTER_MODULE).newsletter.subscribers.forgetPending()
}

export const config = { name: "ses-newsletter-cleanup", schedule: "17 3 * * *" }
