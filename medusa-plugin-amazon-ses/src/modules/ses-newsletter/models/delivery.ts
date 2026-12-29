import { model } from "@medusajs/framework/utils"

/** One campaign to one subscriber. It holds no address, so deleting a subscriber leaves only numbers. */
export const SesNewsletterDelivery = model
  .define("ses_newsletter_delivery", {
    id: model.id({ prefix: "nldel" }).primaryKey(),
    campaign_id: model.text(),
    subscriber_id: model.text(),
    status: model
      .enum([
        "queued",
        "sending",
        "sent",
        "delivered",
        "bounced",
        "complained",
        "failed",
        /** The answer of SES was lost. Never sent again, because it may have arrived. */
        "unknown",
        /** Unsubscribed before its turn came. */
        "skipped",
      ])
      .default("queued"),
    message_id: model.text().index().nullable(),
    error: model.text().nullable(),
    sent_at: model.dateTime().nullable(),
    opened_at: model.dateTime().nullable(),
    clicked_at: model.dateTime().nullable(),
  })
  .indexes([
    { on: ["campaign_id", "subscriber_id"], unique: true },
    { on: ["campaign_id", "status"] },
  ])
