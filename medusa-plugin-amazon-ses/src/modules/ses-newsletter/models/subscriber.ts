import { model } from "@medusajs/framework/utils"

export const NewsletterSubscriber = model
  .define("ses_newsletter_subscriber", {
    id: model.id({ prefix: "nlsub" }).primaryKey(),
    /** Lower case. */
    email: model.text().searchable().unique(),
    status: model.enum(["pending", "subscribed", "unsubscribed", "bounced", "complained"]).default("pending"),
    locale: model.text().nullable(),
    customer_id: model.text().index().nullable(),

    /** Proof of consent: where it was given and to what words. */
    source: model.text().nullable(),
    consent_text: model.text().nullable(),
    consented_at: model.dateTime().nullable(),
    confirmed_at: model.dateTime().nullable(),
    unsubscribed_at: model.dateTime().nullable(),

    /** Only the hash is kept: the token itself is in the e-mail. */
    confirm_hash: model.text().index().nullable(),
    confirm_expires_at: model.dateTime().nullable(),
    confirm_sent_at: model.dateTime().nullable(),
    /** Stays the same, so the link in an old campaign works for ever. */
    unsubscribe_token: model.text().unique(),
  })
  .indexes([{ on: ["status", "locale"] }])
