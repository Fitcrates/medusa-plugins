import type { Knex } from "@medusajs/framework/mikro-orm/knex"
import type { Logger } from "@medusajs/framework/types"
import { MedusaService } from "@medusajs/framework/utils"
import { Newsletter } from "../../lib/newsletter"
import { SesNewsletterCampaign } from "./models/campaign"
import { SesNewsletterDelivery } from "./models/delivery"
import { SesNewsletterSubscriber } from "./models/subscriber"

type Dependencies = { logger: Logger; __pg_connection__: Knex }

export default class SesNewsletterModuleService extends MedusaService({
  SesNewsletterSubscriber,
  SesNewsletterCampaign,
  SesNewsletterDelivery,
}) {
  readonly newsletter: Newsletter

  constructor(container: Dependencies, options?: Record<string, unknown>) {
    super(...arguments)
    this.newsletter = new Newsletter(options, () => container.__pg_connection__, container.logger)
    if (this.newsletter.problem) {
      container.logger.warn(`Amazon SES: the plugin is off, ${this.newsletter.problem}`)
    }
  }
}
