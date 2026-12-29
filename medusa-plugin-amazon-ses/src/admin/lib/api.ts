declare const __BACKEND_URL__: string | undefined

const base = (typeof __BACKEND_URL__ === "string" ? __BACKEND_URL__ : "").replace(/\/$/, "")
export const exportUrl = `${base}/admin/newsletter/subscribers/export`

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`${base}/admin/newsletter${path}`, {
    method,
    credentials: "include",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(data.message || `The request failed (${response.status})`)
  }
  return data
}

export type SubscriberStatus = "pending" | "subscribed" | "unsubscribed" | "bounced" | "complained"
export type Subscriber = {
  id: string
  email: string
  status: SubscriberStatus
  locale: string | null
  source: string | null
  created_at: string
}
export type Stats = Record<
  "recipients" | "queued" | "sent" | "delivered" | "bounced" | "complained" | "opened" | "clicked" | "failed" | "unknown",
  number
>
export type Draft = {
  subject: string
  preheader: string | null
  format: "text" | "html"
  content: string
  locale: string | null
}
export type Campaign = Draft & {
  id: string
  status: "draft" | "scheduled" | "sending" | "paused" | "sent"
  scheduled_at: string | null
  started_at: string | null
  finished_at: string | null
  note: string | null
  created_at: string
  stats: Stats | null
  audience?: number
}
export type Status = {
  enabled: boolean
  problem: string | null
  demo: boolean
  region: string | null
  from: string
  verified: boolean | null
  account: { production: boolean; sending: boolean; daily: number; sentToday: number; perSecond: number } | null
  shop: string
  address: string
  double_opt_in: boolean
  default_locale: string
  configuration_set: string | null
  campaign_problem: string | null
  webhook: { enabled: boolean; url: string }
  subscribers: Record<SubscriberStatus, number> & { locales: { locale: string | null; count: number }[] }
}

export const CAMPAIGN_COLORS = {
  draft: "grey",
  scheduled: "blue",
  sending: "orange",
  paused: "red",
  sent: "green",
} as const
export const SUBSCRIBER_COLORS = {
  pending: "orange",
  subscribed: "green",
  unsubscribed: "grey",
  bounced: "red",
  complained: "red",
} as const

/** The name of a language in the language of the admin. */
export function languageName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code
  } catch {
    return code
  }
}
