import { randomUUID } from "node:crypto"
import { GetAccountCommand, GetEmailIdentityCommand, SendEmailCommand, SESv2Client } from "@aws-sdk/client-sesv2"
import type { SesOptions } from "./options"

export type Email = {
  to: string
  from?: string
  replyTo?: string
  subject: string
  html?: string
  text?: string
  headers?: Record<string, string>
  tags?: Record<string, string>
  configurationSet?: string
  attachments?: { filename: string; content: Buffer; contentType?: string; id?: string; inline?: boolean }[]
}

export type SesErrorCode =
  /** Only this e-mail is wrong; the next one may work. */
  | "rejected"
  /** Not sent, too fast or over the daily limit. Safe to try later. */
  | "busy"
  /** Keys, permissions, an unverified sender or a blocked account: nothing will work until a person helps. */
  | "blocked"
  /** The answer was lost, so the e-mail may have gone out. */
  | "unknown"

export class SesError extends Error {
  constructor(
    readonly code: SesErrorCode,
    message: string
  ) {
    super(message)
    this.name = "SesError"
  }
}

const BUSY = ["TooManyRequestsException", "ThrottlingException", "Throttling", "LimitExceededException"]
const BLOCKED = [
  "AccountSuspendedException",
  "SendingPausedException",
  "MailFromDomainNotVerifiedException",
  "NotFoundException",
  "CredentialsProviderError",
]
/** The connection was never made. */
const UNREACHED = ["ENOTFOUND", "ECONNREFUSED", "EAI_AGAIN"]

export function readError(error: unknown): SesError {
  if (error instanceof SesError) {
    return error
  }
  const { name = "", message = "", code, $metadata } = (error ?? {}) as {
    name?: string
    message?: string
    code?: string
    $metadata?: { httpStatusCode?: number }
  }
  const status = $metadata?.httpStatusCode
  const text = `Amazon SES: ${message || name}`
  if (BUSY.includes(name) || status === 429 || UNREACHED.includes(code ?? "")) {
    return new SesError("busy", text)
  }
  if (BLOCKED.includes(name) || status === 401 || status === 403 || /not verified/i.test(message)) {
    return new SesError("blocked", text)
  }
  if (status && status >= 400 && status < 500 && status !== 408) {
    return new SesError("rejected", text)
  }
  return new SesError("unknown", "Amazon SES did not answer, so the e-mail may or may not have been sent")
}

/** Names outside ASCII have to be encoded, or SES refuses the address. */
export function encodeAddress(value: string): string {
  const [, name, email] = value.match(/^\s*([^<]*?)\s*<([^>]+)>\s*$/) ?? []
  if (!email) {
    return value.trim()
  }
  const plain = name.replace(/["\\]/g, "")
  if (/^[\x20-\x7e]*$/.test(plain)) {
    return `"${plain}" <${email}>`
  }
  // One encoded word holds up to 75 characters, so a long name takes a few.
  const words: string[] = []
  let part = ""
  for (const char of plain) {
    if (Buffer.byteLength(part + char) > 42) {
      words.push(part)
      part = ""
    }
    part += char
  }
  return `${[...words, part].map((word) => `=?UTF-8?B?${Buffer.from(word).toString("base64")}?=`).join(" ")} <${email}>`
}

export type Account = {
  /** Outside the sandbox an account can write to anybody. */
  production: boolean
  sending: boolean
  daily: number
  sentToday: number
  perSecond: number
}

export class Mailer {
  private client: SESv2Client | null = null
  private accountCache: { until: number; value: Promise<Account> } | null = null

  constructor(private readonly options: SesOptions) {}

  private get ses(): SESv2Client {
    const { region, accessKeyId, secretAccessKey, useDefaultCredentials, timeoutMs } = this.options
    return (this.client ??= new SESv2Client({
      region,
      ...(useDefaultCredentials ? {} : { credentials: { accessKeyId: accessKeyId!, secretAccessKey: secretAccessKey! } }),
      // The library would repeat a request whose answer was lost, and the person would get two e-mails.
      maxAttempts: 1,
      requestHandler: { requestTimeout: timeoutMs, connectionTimeout: 5000, throwOnRequestTimeout: true },
    }))
  }

  async send(email: Email): Promise<string> {
    if (this.options.demo) {
      return `demo-${randomUUID()}`
    }
    const utf8 = (Data: string) => ({ Data, Charset: "UTF-8" })
    try {
      const { MessageId } = await this.ses.send(
        new SendEmailCommand({
          FromEmailAddress: encodeAddress(email.from ?? this.options.from),
          Destination: { ToAddresses: [email.to] },
          ...(email.replyTo ? { ReplyToAddresses: [encodeAddress(email.replyTo)] } : {}),
          ...(email.configurationSet ? { ConfigurationSetName: email.configurationSet } : {}),
          ...(email.tags ? { EmailTags: Object.entries(email.tags).map(([Name, Value]) => ({ Name, Value })) } : {}),
          Content: {
            Simple: {
              Subject: utf8(email.subject.replace(/\s+/g, " ").trim()),
              Body: {
                ...(email.html ? { Html: utf8(email.html) } : {}),
                ...(email.text ? { Text: utf8(email.text) } : {}),
              },
              ...(email.headers
                ? { Headers: Object.entries(email.headers).map(([Name, Value]) => ({ Name, Value })) }
                : {}),
              ...(email.attachments?.length
                ? {
                    Attachments: email.attachments.map((entry) => ({
                      FileName: entry.filename,
                      RawContent: entry.content,
                      ...(entry.contentType ? { ContentType: entry.contentType } : {}),
                      ...(entry.id ? { ContentId: entry.id } : {}),
                      ContentDisposition: entry.inline ? ("INLINE" as const) : ("ATTACHMENT" as const),
                    })),
                  }
                : {}),
            },
          },
        })
      )
      return MessageId ?? ""
    } catch (error) {
      throw readError(error)
    }
  }

  account(): Promise<Account> {
    if (this.options.demo) {
      return Promise.resolve({ production: true, sending: true, daily: 50_000, sentToday: 0, perSecond: 14 })
    }
    if (this.accountCache && this.accountCache.until > Date.now()) {
      return this.accountCache.value
    }
    const value = this.ses.send(new GetAccountCommand({})).then(
      (data) => ({
        production: Boolean(data.ProductionAccessEnabled),
        sending: Boolean(data.SendingEnabled),
        daily: data.SendQuota?.Max24HourSend ?? 0,
        sentToday: data.SendQuota?.SentLast24Hours ?? 0,
        perSecond: data.SendQuota?.MaxSendRate ?? 1,
      }),
      (error) => {
        this.accountCache = null
        throw readError(error)
      }
    )
    this.accountCache = { until: Date.now() + 60_000, value }
    return value
  }

  /** `null` when it can't be told, for example because the key may only send. */
  async verified(from: string): Promise<boolean | null> {
    if (this.options.demo) {
      return true
    }
    const email = from.match(/<([^>]+)>/)?.[1] ?? from
    const states = await Promise.all(
      [email, email.split("@")[1]].map((EmailIdentity) =>
        this.ses.send(new GetEmailIdentityCommand({ EmailIdentity })).then(
          (data) => Boolean(data.VerifiedForSendingStatus),
          (error) => (error?.name === "NotFoundException" ? false : null)
        )
      )
    )
    return states.includes(true) ? true : states.includes(null) ? null : false
  }
}
