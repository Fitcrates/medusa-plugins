import { z } from "@medusajs/framework/zod"
import type { Messages } from "./messages"

/** `shop@example.com` or `My shop <shop@example.com>`. */
const address = z
  .string()
  .regex(/^(?:[^<>\r\n]+<[^\s<>@]+@[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+)$/, "is not an e-mail address")

const web = (value: string) => /^https?:\/\//i.test(value) && URL.canParse(value)
/** A page of the storefront, with room for the language. */
const page = z.string().refine((value) => web(value.replaceAll("{locale}", "en")), "has to be a whole address, like https://example.com/{locale}/newsletter")

const messages = z.record(z.string(), z.custom<Partial<Messages>>((value) => Boolean(value) && typeof value === "object"))

export type EmailContent = { subject: string; html?: string; text?: string }
export type EmailTemplate = (data: Record<string, unknown>, context: { to: string }) => EmailContent | Promise<EmailContent>
export type ConfirmationTemplate = (input: { url: string; locale: string; email: string }) => EmailContent | Promise<EmailContent>

const fn = <T>() => z.custom<T>((value) => typeof value === "function", "has to be a function")

const schema = z.object({
  region: z.string().min(1).optional(),
  accessKeyId: z.string().min(1).optional(),
  secretAccessKey: z.string().min(1).optional(),
  /** Take the credentials from the machine, for example an IAM role, instead of the two keys. */
  useDefaultCredentials: z.boolean().default(false),
  /** Verified in SES. */
  from: address.optional(),
  replyTo: address.optional(),
  /** Sends events (bounces, complaints, opens) to SNS. */
  configurationSet: z.string().optional(),
  /** The SNS topic with those events. Without it the webhook stays closed. */
  topicArn: z
    .string()
    .regex(/^arn:aws[\w-]*:sns:[\w-]+:\d{12}:[\w.-]+$/, "is not the ARN of an SNS topic")
    .optional(),
  /** Public address of the Medusa server, used in links. */
  backendUrl: z.string().refine(web, "has to be a whole address, like https://api.example.com").default("http://localhost:9000"),

  /** Contents of e-mails sent through Medusa's notifications, by the name of the template. */
  templates: z.record(z.string(), fn<EmailTemplate>()).default({}),

  newsletter: z
    .object({
      /** When it differs from the one for other e-mails, which is good for their delivery. */
      from: address.optional(),
      replyTo: address.optional(),
      configurationSet: z.string().optional(),
      brand: z
        .object({
          name: z.string().default(""),
          logoUrl: z.url().optional(),
          url: z.url().optional(),
          color: z
            .string()
            .regex(/^#[0-9a-fA-F]{6}$/, "has to look like #1d4a4c")
            .default("#18181b"),
          /** Who sends it and where from. The law asks for it in many countries. */
          address: z.string().default(""),
        })
        .default({ name: "", color: "#18181b", address: "" }),
      defaultLocale: z.string().default("en"),
      /** Texts of more languages, or other texts for the built-in English, Polish and Norwegian. */
      messages: messages.default({}),
      /** Off: an address is subscribed at once, without proof that it belongs to the person. */
      doubleOptIn: z.boolean().default(true),
      confirmationEmail: fn<ConfirmationTemplate>().optional(),
      /** Stops a robot from using your form to flood people with confirmations. */
      maxConfirmationsPerHour: z.number().int().positive().default(300),
      /** Pages of your storefront instead of the built-in ones. `{locale}` is replaced, the token is added. */
      confirmUrl: page.optional(),
      unsubscribeUrl: page.optional(),
      /** E-mails per second. By default 80% of what your SES account allows. */
      ratePerSecond: z.number().positive().optional(),
      /** A campaign is paused above this share of bounces. SES blocks accounts at 0.1. */
      maxBounceRate: z.number().positive().max(1).default(0.08),
    })
    .default({
      brand: { name: "", color: "#18181b", address: "" },
      defaultLocale: "en",
      messages: {},
      doubleOptIn: true,
      maxConfirmationsPerHour: 300,
      maxBounceRate: 0.08,
    }),

  /** Nothing leaves the server: every e-mail counts as sent. */
  demo: z.boolean().default(false),
  timeoutMs: z.number().int().min(1000).max(60_000).default(15_000),
})

export type SesOptions = z.output<typeof schema> & { from: string }
export type SesPluginOptions = z.input<typeof schema>

/** Empty environment variables arrive as `undefined` or `""`; both mean "not set". */
function withoutEmpty(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return value
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined && entry !== null && entry !== "")
      .map(([key, entry]) => [key, withoutEmpty(entry)])
  )
}

export type ParsedOptions =
  | { options: SesOptions; problem?: undefined }
  | { options?: undefined; problem: string }

/** Never throws: a wrong option switches the plugin off, it must not stop the shop. */
export function parseOptions(input: unknown): ParsedOptions {
  const parsed = schema.safeParse(withoutEmpty(input ?? {}))
  if (!parsed.success) {
    const [issue] = parsed.error.issues
    return { problem: `option "${issue.path.join(".")}": ${issue.message}` }
  }
  const options = parsed.data
  if (options.demo) {
    return { options: { ...options, from: options.from ?? "demo@example.com" } }
  }
  const missing = [
    !options.region && "region",
    !options.from && "from",
    !options.useDefaultCredentials && !options.accessKeyId && "accessKeyId",
    !options.useDefaultCredentials && !options.secretAccessKey && "secretAccessKey",
  ].filter(Boolean)
  return missing.length ? { problem: `missing ${missing.join(", ")}` } : { options: { ...options, from: options.from! } }
}
