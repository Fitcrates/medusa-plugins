import { z } from "@medusajs/framework/zod"

const parcel = z.object({
  /** Kilograms. */
  weight: z.number().positive(),
  /** Centimetres. */
  length: z.number().positive(),
  width: z.number().positive(),
  height: z.number().positive(),
})

const schema = z.object({
  clientId: z.string().min(1).optional(),
  clientSecret: z.string().min(1).optional(),
  environment: z.enum(["production", "sandbox"]).default("production"),
  /** Public address of the Medusa server; the sign-in at Furgonetka comes back to it. */
  backendUrl: z.url().default("http://localhost:9000"),
  /** Only when the admin runs on another address than the server. */
  adminUrl: z.url().optional(),

  /** Contact details of the sender. The address comes from the stock location. */
  sender: z
    .object({
      name: z.string().optional(),
      company: z.string().optional(),
      email: z.string().optional(),
      phone: z.string().optional(),
    })
    .default({}),
  /** Used when products have no weight or size. */
  parcel: parcel.default({ weight: 1, length: 30, width: 20, height: 15 }),
  /** Units of the weight and size fields of your products. */
  weightUnit: z.enum(["g", "kg"]).default("g"),
  dimensionUnit: z.enum(["mm", "cm"]).default("cm"),
  /** What is in the parcel; some carriers print it on the label. */
  contents: z.string().min(2).max(30).default("Zamówienie"),
  /** Insure every parcel for the value of its products. */
  insure: z.boolean().default(false),
  /** Bank account for cash on delivery. Without it the field is hidden. */
  cod: z.object({ iban: z.string().min(10), name: z.string().min(2) }).optional(),

  /** Prepare a draft in Furgonetka as soon as a fulfillment is created. Drafts are free. */
  prepare: z.boolean().default(true),
  /** Also order it straight away. This costs money, so it is off. */
  autoOrder: z.boolean().default(false),
  /** With `autoOrder`: dearer shipments wait for a person. PLN, gross. */
  autoOrderLimit: z.number().positive().default(100),
  /** When the order is marked as shipped, which is what usually e-mails the customer. */
  markShipped: z.enum(["collected", "ordered", "never"]).default("collected"),
  markDelivered: z.boolean().default(true),
  labelFormat: z.enum(["a4", "a6"]).default("a6"),

  /** Prices of shipping options with the calculated price type. */
  pricing: z
    .object({
      basis: z.enum(["gross", "net"]).default("gross"),
      markupPercent: z.number().default(0),
      markupAmount: z.number().default(0),
      /** Charged when Furgonetka can't answer, in PLN. Without it such an option can't be chosen then. */
      fallbackAmount: z.number().nonnegative().optional(),
      /** How many PLN one unit of a currency costs, for example `{ eur: 4.3 }`. */
      exchangeRates: z.record(z.string(), z.number().positive()).default({}),
    })
    .default({ basis: "gross", markupPercent: 0, markupAmount: 0, exchangeRates: {} }),

  /** Key of Furgonetka's points map, handed to the storefront. It is public by design. */
  mapApiKey: z.string().optional(),
  /** Invented answers instead of Furgonetka: for trying the plugin out without an account. */
  demo: z.boolean().default(false),
  timeoutMs: z.number().int().min(1000).max(60_000).default(15_000),
})

export type FurgonetkaOptions = z.output<typeof schema>
export type FurgonetkaPluginOptions = z.input<typeof schema>
export type Parcel = z.output<typeof parcel> & { value?: number }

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
  | { options: FurgonetkaOptions; problem?: undefined }
  | { options?: undefined; problem: string }

/** Never throws: a wrong option switches the plugin off, it must not stop the shop. */
export function parseOptions(input: unknown): ParsedOptions {
  const parsed = schema.safeParse(withoutEmpty(input ?? {}))
  if (!parsed.success) {
    const [issue] = parsed.error.issues
    return { problem: `option "${issue.path.join(".")}": ${issue.message}` }
  }
  const options = parsed.data
  if (!options.demo && !(options.clientId && options.clientSecret)) {
    return { problem: "clientId and clientSecret are missing" }
  }
  return { options }
}
