import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { Modules } from "@medusajs/framework/utils"
import { SES_NEWSLETTER_MODULE } from "../modules/ses-newsletter"
import type SesNewsletterModuleService from "../modules/ses-newsletter/service"

/** Someone who deletes the account wants to be forgotten here as well. */
export default async function sesNewsletterCustomerDeleted({ event: { data }, container }: SubscriberArgs<{ id: string }>) {
  const customer = await container
    .resolve(Modules.CUSTOMER)
    .retrieveCustomer(data.id, { select: ["id", "email", "has_account"], withDeleted: true })
    .catch(() => null)
  await container.resolve<SesNewsletterModuleService>(SES_NEWSLETTER_MODULE).newsletter.subscribers.erase({
    customer_id: data.id,
    // A guest record can go while the same person keeps an account.
    ...(customer?.has_account && customer.email ? { email: customer.email } : {}),
  })
}

export const config: SubscriberConfig = {
  event: "customer.deleted",
  context: { subscriberId: "ses-newsletter-customer-deleted" },
}
