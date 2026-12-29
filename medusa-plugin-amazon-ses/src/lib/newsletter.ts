import { setTimeout as sleep } from "node:timers/promises"
import type { Knex } from "@medusajs/framework/mikro-orm/knex"
import type { Logger } from "@medusajs/framework/types"
import { MedusaError } from "@medusajs/framework/utils"
import { personalize, renderCampaign, renderConfirmation, type CampaignContent } from "./emails"
import { Mailer, readError } from "./mailer"
import { parseOptions, type EmailContent, type SesOptions } from "./options"
import { CampaignStore, SubscriberStore, type Campaign, type Claimed } from "./store"

/** Below this many e-mails a share of bounces says nothing. */
const BOUNCE_SAMPLE = 50
/** So many lost answers in a row mean that SES or the network is down. */
const MAX_UNKNOWN_IN_ROW = 5

export class Newsletter {
  readonly problem: string | null
  readonly subscribers: SubscriberStore
  readonly campaigns: CampaignStore
  private readonly parsed: SesOptions | null
  private readonly sender: Mailer | null

  constructor(
    options: unknown,
    db: () => Knex,
    private readonly logger: Pick<Logger, "info" | "warn">
  ) {
    const result = parseOptions(options)
    this.problem = result.problem ?? null
    this.parsed = result.options ?? null
    this.sender = result.options ? new Mailer(result.options) : null
    this.subscribers = new SubscriberStore(db)
    this.campaigns = new CampaignStore(db)
  }

  get enabled() {
    return Boolean(this.parsed)
  }

  get options(): SesOptions {
    return this.parsed ?? this.disabled()
  }

  get mailer(): Mailer {
    return this.sender ?? this.disabled()
  }

  private disabled(): never {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, `The Amazon SES plugin is off: ${this.problem}`)
  }

  /* Links */

  link(kind: "confirm" | "unsubscribe", token: string, locale: string | null): string {
    const { newsletter, backendUrl } = this.options
    const own = kind === "confirm" ? newsletter.confirmUrl : newsletter.unsubscribeUrl
    const url = own
      ? new URL(own.replaceAll("{locale}", locale ?? newsletter.defaultLocale))
      : new URL(`/hooks/newsletter/${kind}`, backendUrl)
    url.searchParams.set("token", token)
    return url.toString()
  }

  /** Mail programs post to it by themselves, so it always leads to this server. */
  private oneClickUrl(token: string): string {
    const url = new URL("/hooks/newsletter/unsubscribe", this.options.backendUrl)
    url.searchParams.set("token", token)
    return url.toString()
  }

  private envelope(content: EmailContent) {
    const { newsletter, from, replyTo, configurationSet } = this.options
    return {
      ...content,
      from: newsletter.from ?? from,
      replyTo: newsletter.replyTo ?? replyTo,
      configurationSet: newsletter.configurationSet ?? configurationSet,
    }
  }

  /* Confirmation */

  async sendConfirmation(subscriberId: string): Promise<void> {
    const issued = await this.subscribers.issueConfirmation(subscriberId, this.options.newsletter.maxConfirmationsPerHour)
    if (issued === "too_many") {
      this.logger.warn("Newsletter: too many sign-ups in the last hour, so a confirmation was not sent")
      return
    }
    if (!issued) {
      return
    }
    const { subscriber, token } = issued
    const content = await renderConfirmation(this.options, {
      url: this.link("confirm", token, subscriber.locale),
      locale: subscriber.locale,
      email: subscriber.email,
    })
    try {
      await this.mailer.send({ ...this.envelope(content), to: subscriber.email })
    } catch (error) {
      const { code, message } = readError(error)
      if (code === "busy" || code === "blocked") {
        // Thrown, so Medusa's event bus tries again.
        await this.subscribers.withdrawConfirmation(subscriber.id)
        throw error
      }
      this.logger.warn(`Newsletter: the confirmation of ${subscriber.id} was not sent: ${message}`)
    }
  }

  /* Campaigns */

  async sendTest(content: CampaignContent, to: string, locale: string | null): Promise<void> {
    const email = personalize(renderCampaign(content, this.options, locale), this.link("unsubscribe", "test", locale))
    await this.mailer.send({ ...this.envelope({ ...email, subject: `[Test] ${email.subject}` }), to })
  }

  /** Sends what is due until `deadline`. One run at a time: the caller holds a lock. */
  async run(deadline: number): Promise<number> {
    await this.campaigns.giveUpStale()
    await this.campaigns.startDue()
    let sent = 0
    let campaign = await this.campaigns.nextToSend()
    if (!campaign) {
      return sent
    }

    const rate = await this.rate()
    const size = Math.max(1, Math.floor(rate))
    while (campaign && Date.now() < deadline) {
      const result = await this.sendCampaign(campaign, size, (size / rate) * 1000, deadline)
      sent += result.sent
      if (result.stop) {
        break
      }
      campaign = await this.campaigns.nextToSend()
    }
    return sent
  }

  private async rate(): Promise<number> {
    const { ratePerSecond } = this.options.newsletter
    if (ratePerSecond) {
      return ratePerSecond
    }
    // The rest is left for order confirmations and other e-mails of the shop.
    const account = await this.mailer.account().catch(() => null)
    return Math.max(1, (account?.perSecond ?? 1) * 0.8)
  }

  private async sendCampaign(campaign: Campaign, size: number, pauseMs: number, deadline: number) {
    const rendered = new Map<string, Required<EmailContent>>()
    let sent = 0
    let lost = 0

    while (Date.now() < deadline) {
      const started = Date.now()
      const current = await this.campaigns.get(campaign.id)
      if (current.status !== "sending") {
        return { sent, stop: false }
      }
      const note = await this.tooManyBounces(campaign.id)
      if (note) {
        await this.campaigns.move(campaign.id, ["sending"], { status: "paused", note })
        return { sent, stop: false }
      }

      const batch = await this.campaigns.claim(campaign.id, size)
      if (!batch.length) {
        return { sent, stop: !(await this.campaigns.finishIfDone(campaign.id)) }
      }
      const results = await Promise.all(batch.map((entry) => this.deliver(campaign, entry, rendered)))
      sent += results.filter((result) => result.code === "sent").length
      lost = results.every((result) => result.code === "unknown") ? lost + results.length : 0

      const blocked = results.find((result) => result.code === "blocked")
      if (blocked || lost >= MAX_UNKNOWN_IN_ROW) {
        await this.campaigns.move(campaign.id, ["sending"], { status: "paused", note: blocked?.message ?? "Amazon SES is not answering" })
        return { sent, stop: true }
      }
      const busy = results.find((result) => result.code === "busy")
      if (busy) {
        // The daily limit or a moment of too many requests: the next run goes on.
        await this.campaigns.move(campaign.id, ["sending"], { note: busy.message ?? null })
        return { sent, stop: true }
      }
      if (current.note) {
        await this.campaigns.move(campaign.id, ["sending"], { note: null })
      }
      await sleep(Math.max(0, pauseMs - (Date.now() - started)))
    }
    return { sent, stop: true }
  }

  private async deliver(campaign: Campaign, { id, subscriber }: Claimed, rendered: Map<string, Required<EmailContent>>) {
    if (!subscriber) {
      await this.campaigns.settle(id, { status: "skipped" })
      return { code: "skipped" as const, message: undefined }
    }
    const locale = subscriber.locale ?? this.options.newsletter.defaultLocale
    const content = rendered.get(locale) ?? renderCampaign(campaign, this.options, locale)
    rendered.set(locale, content)
    try {
      const messageId = await this.mailer.send({
        ...this.envelope(personalize(content, this.link("unsubscribe", subscriber.unsubscribe_token, subscriber.locale))),
        to: subscriber.email,
        headers: {
          "List-Unsubscribe": `<${this.oneClickUrl(subscriber.unsubscribe_token)}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
        // Comes back in the events, even when they are quicker than the answer.
        tags: { delivery: id, campaign: campaign.id },
      })
      await this.campaigns.settle(id, { status: "sent", message_id: messageId })
      return { code: "sent" as const, message: undefined }
    } catch (error) {
      const { code, message } = readError(error)
      const status = { rejected: "failed", busy: "queued", blocked: "queued", unknown: "unknown" }[code]
      await this.campaigns.settle(id, { status, error: message })
      return { code, message }
    }
  }

  private async tooManyBounces(campaignId: string): Promise<string | null> {
    const { [campaignId]: stats } = await this.campaigns.stats([campaignId])
    const { maxBounceRate } = this.options.newsletter
    if (!stats || stats.sent < BOUNCE_SAMPLE || stats.bounced / stats.sent <= maxBounceRate) {
      return null
    }
    return `Paused: ${stats.bounced} of ${stats.sent} e-mails bounced. Clean the list before you go on, or Amazon may block the account`
  }
}
