import { createVerify } from "node:crypto"
import type { Newsletter } from "./newsletter"

export type SnsMessage = {
  Type: "Notification" | "SubscriptionConfirmation" | "UnsubscribeConfirmation"
  MessageId: string
  TopicArn: string
  Message: string
  Timestamp: string
  Subject?: string
  Token?: string
  SubscribeURL?: string
  SignatureVersion: string
  Signature: string
  SigningCertURL: string
}

const SNS_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/

/** Only addresses of Amazon itself are ever opened. */
export function snsUrl(value: unknown): URL | null {
  try {
    const url = new URL(String(value))
    return url.protocol === "https:" && SNS_HOST.test(url.hostname) && !url.port && !url.username ? url : null
  } catch {
    return null
  }
}

export function readSnsMessage(body: unknown): SnsMessage | null {
  try {
    const data = typeof body === "string" ? JSON.parse(body) : body
    const required = ["Type", "MessageId", "TopicArn", "Message", "Timestamp", "Signature", "SigningCertURL"]
    return data && required.every((key) => typeof data[key] === "string") ? (data as SnsMessage) : null
  } catch {
    return null
  }
}

function signedText(message: SnsMessage): string {
  const keys: (keyof SnsMessage)[] =
    message.Type === "Notification"
      ? ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"]
      : ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"]
  return keys
    .filter((key) => message[key] !== undefined && message[key] !== null)
    .map((key) => `${key}\n${message[key]}\n`)
    .join("")
}

const certificates = new Map<string, string>()

async function certificate(url: URL): Promise<string> {
  const known = certificates.get(url.href)
  if (known) {
    return known
  }
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(10_000) })
  if (!response.ok) {
    throw new Error(`The certificate of Amazon SNS could not be read (${response.status})`)
  }
  const pem = await response.text()
  if (certificates.size > 10) {
    certificates.clear()
  }
  certificates.set(url.href, pem)
  return pem
}

/** The signature proves that Amazon sent it, the topic that it is meant for this shop. */
export async function verifySns(message: SnsMessage, topicArn: string): Promise<boolean> {
  const url = snsUrl(message.SigningCertURL)
  if (message.TopicArn !== topicArn || !url || !url.pathname.endsWith(".pem")) {
    return false
  }
  return createVerify(message.SignatureVersion === "2" ? "RSA-SHA256" : "RSA-SHA1")
    .update(signedText(message), "utf8")
    .verify(await certificate(url), message.Signature, "base64")
}

type SesEvent = {
  eventType?: string
  notificationType?: string
  mail?: { messageId?: string; timestamp?: string; tags?: Record<string, string[]> }
  bounce?: { bounceType?: string; bounceSubType?: string; timestamp?: string; bouncedRecipients?: { emailAddress?: string; status?: string }[] }
  complaint?: { timestamp?: string; complainedRecipients?: { emailAddress?: string }[] }
  reject?: { reason?: string }
}

const addresses = (list: { emailAddress?: string }[] | undefined) =>
  (list ?? []).flatMap((entry) => {
    // SES may give it as "Name <address>".
    const value = entry.emailAddress?.match(/<([^>]+)>/)?.[1] ?? entry.emailAddress
    return value ? [value] : []
  })

const time = (value: string | undefined) => (value && !Number.isNaN(Date.parse(value)) ? new Date(value) : undefined)

/** Takes both forms: event publishing of a configuration set and the older identity notifications. */
export async function recordSesEvent(newsletter: Newsletter, text: string): Promise<void> {
  let event: SesEvent
  try {
    event = JSON.parse(text)
  } catch {
    // SNS greets a new topic with plain text.
    return
  }
  const where = { id: event.mail?.tags?.delivery?.[0], message_id: event.mail?.messageId }
  const { campaigns, subscribers } = newsletter
  switch (event.eventType ?? event.notificationType) {
    case "Delivery":
      return campaigns.record({ type: "delivered" }, where)
    case "Open":
      return campaigns.record({ type: "opened" }, where)
    case "Click":
      return campaigns.record({ type: "clicked" }, where)
    case "Reject":
      return campaigns.record({ type: "failed", error: event.reject?.reason ?? "Rejected by Amazon SES" }, where)
    case "Bounce": {
      // A full mailbox or a break in work is not a reason to lose a subscriber.
      if (event.bounce?.bounceType !== "Permanent") {
        return
      }
      const { bounceSubType, bouncedRecipients, timestamp } = event.bounce
      // Only the codes: the full answer of the other server often repeats the address.
      const error = [bounceSubType, bouncedRecipients?.[0]?.status].filter(Boolean).join(" ")
      await campaigns.record({ type: "bounced", error }, where)
      return subscribers.block(addresses(bouncedRecipients), "bounced", time(timestamp))
    }
    case "Complaint":
      await campaigns.record({ type: "complained" }, where)
      return subscribers.block(addresses(event.complaint?.complainedRecipients), "complained", time(event.complaint?.timestamp))
  }
}
