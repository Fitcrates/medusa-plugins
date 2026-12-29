import { setTimeout as sleep } from "node:timers/promises"
import type { Knex } from "@medusajs/framework/mikro-orm/knex"
import type { Logger } from "@medusajs/framework/types"
import { MedusaError } from "@medusajs/framework/utils"
import { personalize, renderCampaign, renderConfirmation, type CampaignContent } from "./emails"
import { Mailer, readError } from "./mailer"
import { parseOptions, type EmailContent, type SesOptions } from "./options"
import { CampaignStore, SubscriberStore, withoutAddresses, type Campaign, type Claimed } from "./store"

/** Below this many e-mails a share of bounces says nothing. */
const BOUNCE_SAMPLE = 50
/** So many lost answers in a row mean that SES or the network is down. */
const MAX_UNKNOWN_IN_ROW = 5
/** This part of the daily limit is left for order confirmations and other e-mails of the shop. */
const DAILY_RESERVE = 0.1
const CONFIRMATIONS_IN_RUN = 50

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

  /**
   * Why campaigns can't go out yet. Mail programs unsubscribe people by calling this server (RFC 8058),
   * so a campaign with an address nobody can reach would break the law and the sender's reputation.
   */
  get campaignProblem(): string | null {
    const { demo, backendUrl } = this.options
    return demo || new URL(backendUrl).protocol === "https:"
      ? null
      : `Set backendUrl to the public https address of Medusa. Now it is ${backendUrl}, so people could not unsubscribe`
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

  /** What the first try did not send: over the hourly limit, or SES could not take it. */
  async sendWaitingConfirmations(deadline: number): Promise<void> {
    for (const id of await this.subscribers.waitingForConfirmation(CONFIRMATIONS_IN_RUN)) {
      if (Date.now() >= deadline || !(await this.sendConfirmation(id))) {
        return
      }
    }
  }

  /** `false` when there is no point in going on to the next one. */
  async sendConfirmation(subscriberId: string): Promise<boolean> {
    const issued = await this.subscribers.issueConfirmation(subscriberId, this.options.newsletter.maxConfirmationsPerHour)
    if (issued === "too_many") {
      this.logger.warn("Newsletter: too many sign-ups in the last hour, so confirmations wait")
      return false
    }
    if (!issued) {
      return true
    }
    const { subscriber, token } = issued
    let content: EmailContent
    try {
      content = await renderConfirmation(this.options, {
        url: this.link("confirm", token, subscriber.locale),
        locale: subscriber.locale,
        email: subscriber.email,
      })
    } catch (error) {
      // A mistake in the shop's own template. The person gets the e-mail once it is fixed.
      await this.subscribers.requeueConfirmation(token)
      this.logger.warn(`Newsletter: newsletter.confirmationEmail failed: ${withoutAddresses((error as Error).message)}`)
      return false
    }
    try {
      await this.mailer.send({ ...this.envelope(content), to: subscriber.email })
    } catch (error) {
      const { code, message } = readError(error)
      const again = code === "busy" || code === "blocked"
      if (again) {
        await this.subscribers.requeueConfirmation(token)
      }
      this.logger.warn(
        `Newsletter: the confirmation of ${subscriber.id} was not sent${again ? " yet" : ""}: ${withoutAddresses(message)}`
      )
      return !again
    }
    return true
  }

  /* Campaigns */

  async sendTest(content: CampaignContent, to: string, locale: string | null): Promise<void> {
    const email = personalize(renderCampaign(content, this.options, locale), this.link("unsubscribe", "test", locale))
    await this.mailer.send({ ...this.envelope({ ...email, subject: `[Test] ${email.subject}` }), to })
  }

  /** Sends what is due until `deadline`. One run at a time: the caller holds a lock, and `signal` tells when it is lost. */
  async run(deadline: number, signal?: AbortSignal): Promise<number> {
    await this.campaigns.giveUpStale()
    await this.campaigns.startDue()
    let sent = 0
    let campaign = await this.campaigns.nextToSend()
    if (!campaign) {
      return sent
    }

    const { rate, daily } = await this.limits()
    const size = Math.max(1, Math.floor(rate))
    while (campaign && Date.now() < deadline) {
      if (this.campaignProblem) {
        await this.campaigns.move(campaign.id, ["sending"], { status: "paused", note: this.campaignProblem })
        campaign = await this.campaigns.nextToSend()
        continue
      }
      const result = await this.sendCampaign(campaign, { size, pauseMs: (size / rate) * 1000, daily: daily - sent, deadline, signal })
      sent += result.sent
      if (result.stop) {
        break
      }
      campaign = await this.campaigns.nextToSend()
    }
    return sent
  }

  /** The rest is left for order confirmations and other e-mails of the shop. */
  private async limits(): Promise<{ rate: number; daily: number }> {
    const account = await this.mailer.account().catch(() => null)
    return {
      rate: this.options.newsletter.ratePerSecond ?? Math.max(1, (account?.perSecond ?? 1) * 0.8),
      // Amazon says -1 when there is no daily limit.
      daily: account && account.daily > 0 ? Math.floor(account.daily * (1 - DAILY_RESERVE)) - account.sentToday : Infinity,
    }
  }

  private async sendCampaign(
    campaign: Campaign,
    { size, pauseMs, daily, deadline, signal }: { size: number; pauseMs: number; daily: number; deadline: number; signal?: AbortSignal }
  ) {
    const rendered = new Map<string, Required<EmailContent>>()
    let sent = 0
    let lost = 0
    let nextCheck = 0

    while (Date.now() < deadline && !signal?.aborted) {
      const started = Date.now()
      const current = await this.campaigns.get(campaign.id)
      if (current.status !== "sending") {
        return { sent, stop: false }
      }
      if (sent >= nextCheck) {
        nextCheck = sent + BOUNCE_SAMPLE
        const note = await this.tooManyBounces(current)
        if (note) {
          await this.campaigns.move(campaign.id, ["sending"], { status: "paused", note })
          return { sent, stop: false }
        }
      }
      if (sent >= daily) {
        if (await this.campaigns.finishIfDone(campaign.id)) {
          return { sent, stop: false }
        }
        const note = "Close to the daily limit of the Amazon account. The rest goes out when the limit allows it"
        await this.campaigns.move(campaign.id, ["sending"], { note })
        return { sent, stop: true }
      }

      const batch = await this.campaigns.claim(campaign.id, Math.min(size, daily - sent))
      if (!batch.length) {
        return { sent, stop: !(await this.campaigns.finishIfDone(campaign.id)) }
      }
      // All of them, even when the database fails for one: nothing may go on after the lock is given back.
      const settled = await Promise.allSettled(batch.map((entry) => this.deliver(campaign, entry, rendered)))
      const results = settled.map((entry) => {
        if (entry.status === "rejected") {
          throw entry.reason
        }
        return entry.value
      })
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
    const outcome = await this.mailer
      .send({
        ...this.envelope(personalize(content, this.link("unsubscribe", subscriber.unsubscribe_token, subscriber.locale))),
        to: subscriber.email,
        headers: {
          "List-Unsubscribe": `<${this.oneClickUrl(subscriber.unsubscribe_token)}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
        // Comes back in the events, even when they are quicker than the answer.
        tags: { delivery: id, campaign: campaign.id },
      })
      .then(
        (messageId) => ({ code: "sent" as const, message: undefined, messageId }),
        (error) => ({ code: readError(error).code, message: readError(error).message, messageId: undefined })
      )
    // Outside of the catch above: when the database fails now, the e-mail may be on its way, so the row
    // stays as "sending" and later becomes "unknown". It must never go back to the queue.
    const status = { sent: "sent", rejected: "failed", busy: "queued", blocked: "queued", unknown: "unknown" }[outcome.code]
    await this.campaigns.settle(
      id,
      outcome.code === "sent" ? { status, message_id: outcome.messageId } : { status, error: outcome.message }
    )
    return outcome
  }

  private async tooManyBounces({ id, resumed_at }: Campaign): Promise<string | null> {
    const stats = await this.campaigns.bounces(id, resumed_at)
    const { maxBounceRate } = this.options.newsletter
    if (stats.sent < BOUNCE_SAMPLE || stats.bounced / stats.sent <= maxBounceRate) {
      return null
    }
    return `Paused: ${stats.bounced} of ${stats.sent} e-mails bounced. Clean the list before you go on, or Amazon may block the account`
  }
}
