import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { SES_NEWSLETTER_MODULE } from "../modules/ses-newsletter"
import type SesNewsletterModuleService from "../modules/ses-newsletter/service"
import { NewsletterEvents } from "../workflows/subscription"

export default async function sesNewsletterRequested({ event: { data }, container }: SubscriberArgs<{ id: string }>) {
  await container.resolve<SesNewsletterModuleService>(SES_NEWSLETTER_MODULE).newsletter.sendConfirmation(data.id)
}

export const config: SubscriberConfig = {
  event: NewsletterEvents.REQUESTED,
  context: { subscriberId: "ses-newsletter-requested" },
}
