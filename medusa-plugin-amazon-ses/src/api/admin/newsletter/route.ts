import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { shopName } from "../../../lib/emails"
import { readError } from "../../../lib/mailer"
import { newsletterOf } from "../../utils"

/** Everything the admin has to know about the account and the settings. Keys never leave the server. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const newsletter = newsletterOf(req)
  if (!newsletter.enabled) {
    res.json({ enabled: false, problem: newsletter.problem })
    return
  }
  const { options, mailer } = newsletter
  const from = options.newsletter.from ?? options.from
  const [account, verified, subscribers] = await Promise.all([
    mailer.account().catch((error) => ({ error: readError(error).message })),
    mailer.verified(from),
    newsletter.subscribers.counts(),
  ])
  res.json({
    enabled: true,
    problem: "error" in account ? account.error : null,
    demo: options.demo,
    region: options.region ?? null,
    from,
    verified,
    account: "error" in account ? null : account,
    shop: shopName(options),
    address: options.newsletter.brand.address,
    double_opt_in: options.newsletter.doubleOptIn,
    default_locale: options.newsletter.defaultLocale,
    configuration_set: options.newsletter.configurationSet ?? options.configurationSet ?? null,
    campaign_problem: newsletter.campaignProblem,
    webhook: {
      enabled: Boolean(options.topicArn),
      url: new URL("/hooks/amazon-ses/sns", options.backendUrl).toString(),
    },
    subscribers,
  })
}
