import { z } from "@medusajs/framework/zod"

const email = z.string().trim().max(254).pipe(z.email())
const locale = z.string().trim().max(20)

export const Subscribe = z.strictObject({
  email,
  locale: locale.optional(),
  /** Where the form is, for example "footer". */
  source: z.string().trim().max(100).optional(),
  /** The words next to the checkbox, kept as proof of what the person agreed to. */
  consent_text: z.string().trim().max(2000).optional(),
})
export type Subscribe = z.infer<typeof Subscribe>

export const SubscribeMe = Subscribe.omit({ email: true })
export type SubscribeMe = z.infer<typeof SubscribeMe>

export const Token = z.object({ token: z.string().min(1).max(200) })
export type Token = z.infer<typeof Token>

const content = {
  subject: z.string().trim().max(200),
  preheader: z.string().trim().max(200).nullish(),
  format: z.enum(["text", "html"]),
  content: z.string().max(400_000),
  locale: locale.nullish(),
}
export const SaveCampaign = z.strictObject({ ...content, format: content.format.default("text"), content: content.content.default("") })
export type SaveCampaign = z.infer<typeof SaveCampaign>
export const Preview = z.strictObject(content)
export type Preview = z.infer<typeof Preview>
export const SendTest = z.strictObject({ ...content, to: email })
export type SendTest = z.infer<typeof SendTest>
export const Schedule = z.strictObject({ scheduled_at: z.coerce.date().optional() })
export type Schedule = z.infer<typeof Schedule>

export const AddSubscriber = z.strictObject({
  email,
  locale: locale.nullish(),
  /** The person has agreed already, for example on paper. Otherwise they get an e-mail to confirm it. */
  confirmed: z.boolean().default(false),
})
export type AddSubscriber = z.infer<typeof AddSubscriber>

export const ImportSubscribers = z.strictObject({
  rows: z.array(z.object({ email, locale: locale.nullish() })).min(1).max(2000),
  /** Whoever imports the list says that these people have agreed. */
  consent: z.literal(true),
})
export type ImportSubscribers = z.infer<typeof ImportSubscribers>

const page = {
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
}
export const ListCampaigns = z.object(page)
export type ListCampaigns = z.infer<typeof ListCampaigns>
export const ListSubscribers = z.object({
  ...page,
  q: z.string().trim().max(200).optional(),
  status: z.enum(["pending", "subscribed", "unsubscribed", "bounced", "complained"]).optional(),
})
export type ListSubscribers = z.infer<typeof ListSubscribers>
