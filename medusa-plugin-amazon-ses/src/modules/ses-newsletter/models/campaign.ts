import { model } from "@medusajs/framework/utils"

export const SesNewsletterCampaign = model
  .define("ses_newsletter_campaign", {
    id: model.id({ prefix: "nlcmp" }).primaryKey(),
    subject: model.text(),
    preheader: model.text().nullable(),
    /** `text` is Markdown put into the shop's layout, `html` is a whole e-mail of your own. */
    format: model.enum(["text", "html"]).default("text"),
    content: model.text().default(""),
    /** Only subscribers with this language. Empty: everybody. */
    locale: model.text().nullable(),

    status: model.enum(["draft", "scheduled", "sending", "paused", "sent"]).default("draft"),
    scheduled_at: model.dateTime().nullable(),
    started_at: model.dateTime().nullable(),
    finished_at: model.dateTime().nullable(),
    resumed_at: model.dateTime().nullable(),
    /** Why it is paused or waiting. */
    note: model.text().nullable(),
  })
  .indexes([{ on: ["status", "scheduled_at"] }])
