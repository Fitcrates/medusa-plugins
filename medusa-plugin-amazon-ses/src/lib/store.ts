import { createHash, randomBytes, randomUUID } from "node:crypto"
import type { Knex } from "@medusajs/framework/mikro-orm/knex"
import { MedusaError } from "@medusajs/framework/utils"

export const SUBSCRIBERS = "ses_newsletter_subscriber"
export const CAMPAIGNS = "ses_newsletter_campaign"
export const DELIVERIES = "ses_newsletter_delivery"

export type SubscriberStatus = "pending" | "subscribed" | "unsubscribed" | "bounced" | "complained"
export type Subscriber = {
  id: string
  email: string
  status: SubscriberStatus
  locale: string | null
  customer_id: string | null
  source: string | null
  unsubscribe_token: string
}
export type Campaign = {
  id: string
  subject: string
  preheader: string | null
  format: "text" | "html"
  content: string
  locale: string | null
  status: "draft" | "scheduled" | "sending" | "paused" | "sent"
  scheduled_at: Date | null
  started_at: Date | null
  finished_at: Date | null
  resumed_at: Date | null
  note: string | null
}

const CONFIRM_LIFETIME_MS = 3 * 24 * 3600_000
/** One confirmation per address in this time, however often the form is sent. */
const CONFIRM_PAUSE_MS = 10 * 60_000
/** A confirmation that could not go out for so long would only surprise the person. */
const CONFIRM_WAIT_MS = 24 * 3600_000
const FORGET_PENDING_MS = 30 * 24 * 3600_000
/** SES and the database may differ by a moment. */
const CLOCK_SKEW_MS = 5 * 60_000
/** Who can subscribe. A bounced or complained address comes back only when a person in the admin allows it. */
const OPEN: SubscriberStatus[] = ["pending", "unsubscribed"]

const NO_CONFIRMATION = { confirm_hash: null, confirm_requested_at: null }

/** The indexes cover only rows that are not deleted, so every query has to say that it wants those. */
const live = (db: Knex, table: string): Knex.QueryBuilder => db(table).whereNull("deleted_at")

const hash = (value: string) => createHash("sha256").update(value).digest("hex")
const token = () => randomBytes(32).toString("base64url")
const newId = (prefix: string) => `${prefix}_${randomUUID().replaceAll("-", "")}`
const ago = (ms: number) => new Date(Date.now() - ms)

/** Reasons are kept after a person is erased, so they must not hold the address. */
export const withoutAddresses = (text: string) => text.replace(/[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/g, "[address]").slice(0, 300)

export const normalizeEmail = (email: string) => email.trim().toLowerCase()

/** `pl-PL` counts as `pl` when a campaign is for one language. */
export const normalizeLocale = (locale: string | null | undefined) => locale?.trim().toLowerCase().split(/[-_]/)[0] || null

export type SubscribeInput = {
  email: string
  locale?: string | null
  source?: string | null
  consent_text?: string | null
  customer_id?: string | null
}

export class SubscriberStore {
  constructor(private readonly db: () => Knex) {}

  private get table() {
    return live(this.db(), SUBSCRIBERS)
  }

  async byEmail(email: string): Promise<Subscriber | null> {
    return (await this.table.where({ email: normalizeEmail(email) }).first()) ?? null
  }

  /**
   * Records the wish. With `confirmed` the address is subscribed at once, otherwise the status stays
   * as it was until the person confirms it from their mailbox.
   *
   * A link confirms the words saved with it. So while a fresh one is in the mailbox, another try changes
   * nothing, and later the new words come together with a new link and the old one stops working.
   */
  async request(input: SubscribeInput, confirmed: boolean): Promise<{ subscriber: Subscriber; changed: boolean }> {
    const now = new Date()
    const consent = {
      source: input.source || null,
      consent_text: input.consent_text || null,
      consented_at: now,
      confirm_hash: null,
      ...(normalizeLocale(input.locale) ? { locale: normalizeLocale(input.locale) } : {}),
      ...(input.customer_id ? { customer_id: input.customer_id } : {}),
      ...(confirmed
        ? { status: "subscribed", confirmed_at: now, unsubscribed_at: null, confirm_requested_at: null }
        : { confirmed_at: null, confirm_requested_at: now }),
    }
    const email = normalizeEmail(input.email)
    const [created] = await this.table
      .insert({ id: newId("nlsub"), email, status: "pending", unsubscribe_token: token(), ...consent })
      .onConflict(this.db().raw("(email) where deleted_at is null") as never)
      .ignore()
      .returning("*")
    if (created) {
      return { subscriber: created, changed: true }
    }
    const known = this.table.where({ email }).whereIn("status", OPEN)
    if (!confirmed) {
      void known.where((query) => query.whereNull("confirm_sent_at").orWhere("confirm_sent_at", "<", ago(CONFIRM_PAUSE_MS)))
    }
    const [updated] = await known.update({ ...consent, updated_at: now }).returning("*")
    return updated
      ? { subscriber: updated, changed: true }
      : { subscriber: (await this.byEmail(email))!, changed: false }
  }

  /** Whose confirmation has not gone out yet, the longest waiting first. */
  async waitingForConfirmation(limit: number): Promise<string[]> {
    const rows = await this.table
      .select("id")
      .whereIn("status", OPEN)
      .where("confirm_requested_at", ">", ago(CONFIRM_WAIT_MS))
      .orderBy("confirm_requested_at")
      .limit(limit)
    return rows.map((row: { id: string }) => row.id)
  }

  /** A fresh token for a confirmation that waits, or `null` when it has gone out already. */
  async issueConfirmation(id: string, perHour: number): Promise<{ subscriber: Subscriber; token: string } | "too_many" | null> {
    return this.db().transaction(async (trx) => {
      // One at a time, or many sign-ups at once would all fit under the limit.
      await trx.raw("select pg_advisory_xact_lock(hashtext('ses-newsletter-confirmations'))")
      const [{ count }] = await live(trx, SUBSCRIBERS).where("confirm_sent_at", ">", ago(3600_000)).count()
      if (Number(count) >= perHour) {
        return "too_many"
      }
      const value = token()
      const [row] = await live(trx, SUBSCRIBERS)
        .where({ id })
        .whereIn("status", OPEN)
        .whereNotNull("confirm_requested_at")
        .update({
          confirm_hash: hash(value),
          confirm_expires_at: new Date(Date.now() + CONFIRM_LIFETIME_MS),
          confirm_sent_at: new Date(),
          confirm_requested_at: null,
        })
        .returning("*")
      return row ? { subscriber: row, token: value } : null
    })
  }

  /** After an e-mail that surely did not go out: the job tries again. */
  async requeueConfirmation(value: string): Promise<void> {
    await this.table
      .where({ confirm_hash: hash(value) })
      .whereIn("status", OPEN)
      .update({ confirm_sent_at: null, confirm_hash: null, confirm_requested_at: this.db().ref("consented_at") })
  }

  async byConfirmToken(value: string): Promise<Subscriber | null> {
    const row = await this.table.where({ confirm_hash: hash(value) }).where("confirm_expires_at", ">", new Date()).first()
    return row ?? null
  }

  /** Works again for the same link, as people press buttons twice. */
  async confirm(value: string): Promise<{ subscriber: Subscriber; changed: boolean } | null> {
    const link = { confirm_hash: hash(value) }
    const [row] = await this.table
      .where(link)
      .where("confirm_expires_at", ">", new Date())
      .whereIn("status", OPEN)
      .update({ status: "subscribed", confirmed_at: new Date(), unsubscribed_at: null, updated_at: new Date() })
      .returning("*")
    if (row) {
      return { subscriber: row, changed: true }
    }
    const known = await this.table.where({ ...link, status: "subscribed" }).first()
    return known ? { subscriber: known, changed: false } : null
  }

  async byUnsubscribeToken(value: string): Promise<Subscriber | null> {
    return (await this.table.where({ unsubscribe_token: value }).first()) ?? null
  }

  /** Bounced and complained addresses keep their status: it says more. */
  async unsubscribe(where: { id: string } | { unsubscribe_token: string }): Promise<{ subscriber: Subscriber; changed: boolean } | null> {
    const [row] = await this.table
      .where(where)
      .whereIn("status", ["pending", "subscribed"])
      .update({ status: "unsubscribed", unsubscribed_at: new Date(), ...NO_CONFIRMATION, updated_at: new Date() })
      .returning("*")
    if (row) {
      return { subscriber: row, changed: true }
    }
    // A link waiting in the mailbox must not bring the person back either.
    await this.table.where(where).update(NO_CONFIRMATION)
    const known = await this.table.where(where).first()
    return known ? { subscriber: known, changed: false } : null
  }

  /**
   * After a hard bounce or a complaint, whatever e-mail of the shop caused it. Amazon may bring the same
   * event again hours later, so one from before the person last subscribed counts no more.
   */
  async block(emails: string[], status: "bounced" | "complained", at = new Date()): Promise<void> {
    await this.table
      .whereIn("email", emails.map(normalizeEmail))
      .whereNot({ status: "complained" })
      .whereRaw("coalesce(confirmed_at, consented_at, created_at) <= ?", [new Date(at.getTime() + CLOCK_SKEW_MS)])
      .update({ status, unsubscribed_at: new Date(), ...NO_CONFIRMATION, updated_at: new Date() })
  }

  /** The person may sign up again. It subscribes nobody by itself. */
  async unblock(id: string): Promise<boolean> {
    const changed = await this.table
      .where({ id })
      .whereIn("status", ["bounced", "complained"])
      .update({ status: "unsubscribed", confirm_sent_at: null, updated_at: new Date() })
    return changed > 0
  }

  /** People who agreed elsewhere. Nobody who has unsubscribed or bounced comes back this way. */
  async import(rows: { email: string; locale?: string | null }[], source: string): Promise<number> {
    const now = new Date()
    const unique = new Map(rows.map((row) => [normalizeEmail(row.email), normalizeLocale(row.locale)]))
    const list = [...unique].map(([email, locale]) => ({
      id: newId("nlsub"),
      email,
      locale,
      status: "subscribed",
      source,
      consented_at: now,
      confirmed_at: now,
      unsubscribe_token: token(),
    }))
    let added = 0
    for (let start = 0; start < list.length; start += 500) {
      const done = await this.table
        .insert(list.slice(start, start + 500))
        .onConflict(this.db().raw("(email) where deleted_at is null") as never)
        .ignore()
        .returning("id")
      added += done.length
    }
    return added
  }

  /** For good, unlike Medusa's own soft delete: the person asked to be forgotten. */
  async erase(where: { id?: string; customer_id?: string; email?: string }): Promise<number> {
    const conditions = Object.entries(where).filter(([, value]) => value)
    if (!conditions.length) {
      return 0
    }
    return this.table
      .where((query) => conditions.forEach(([key, value]) => void query.orWhere({ [key]: value })))
      .del()
  }

  /** Addresses that never confirmed are not ours to keep. */
  async forgetPending(): Promise<number> {
    return this.table.where({ status: "pending" }).where("updated_at", "<", ago(FORGET_PENDING_MS)).del()
  }

  async audience(locale: string | null): Promise<number> {
    const [{ count }] = await live(this.db(), SUBSCRIBERS)
      .where({ status: "subscribed", ...(locale ? { locale: normalizeLocale(locale) } : {}) })
      .count()
    return Number(count)
  }

  async counts(): Promise<Record<SubscriberStatus, number> & { locales: { locale: string | null; count: number }[] }> {
    const rows: { status: SubscriberStatus; locale: string | null; count: string }[] = await live(this.db(), SUBSCRIBERS)
      .select("status", "locale")
      .count()
      .groupBy("status", "locale") as never
    const total = { pending: 0, subscribed: 0, unsubscribed: 0, bounced: 0, complained: 0 }
    for (const row of rows) {
      total[row.status] += Number(row.count)
    }
    const locales = rows
      .filter((row) => row.status === "subscribed")
      .map((row) => ({ locale: row.locale, count: Number(row.count) }))
      .sort((a, b) => b.count - a.count)
    return { ...total, locales }
  }
}

export type CampaignStats = Record<
  "recipients" | "queued" | "sent" | "delivered" | "bounced" | "complained" | "opened" | "clicked" | "failed" | "unknown",
  number
>
export type Claimed = { id: string; subscriber: Subscriber | null }

export class CampaignStore {
  constructor(private readonly db: () => Knex) {}

  async get(id: string): Promise<Campaign> {
    const row = await live(this.db(), CAMPAIGNS).where({ id }).first()
    if (!row) {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, `There is no campaign ${id}`)
    }
    return row
  }

  /** Changes a campaign only from the expected status, so two people can't both start it. */
  async move(id: string, from: Campaign["status"][], values: Partial<Campaign>): Promise<Campaign | null> {
    const [row] = await live(this.db(), CAMPAIGNS)
      .where({ id })
      .whereIn("status", from)
      .update({ ...values, updated_at: new Date() })
      .returning("*")
    return row ?? null
  }

  /** The list of recipients is fixed when the sending starts. */
  async startDue(): Promise<void> {
    await this.db().transaction(async (trx) => {
      const due: Campaign[] = await trx(CAMPAIGNS)
        .where({ status: "scheduled" })
        .where("scheduled_at", "<=", new Date())
        .forUpdate()
        .skipLocked()
      for (const campaign of due) {
        const audience = trx(SUBSCRIBERS)
          .select(trx.raw("'nldel_' || replace(gen_random_uuid()::text, '-', '')"), trx.raw("?::text", [campaign.id]), "id")
          .where({ status: "subscribed" })
          .whereNull("deleted_at")
        if (campaign.locale) {
          void audience.where({ locale: normalizeLocale(campaign.locale) })
        }
        await trx(trx.raw("?? (id, campaign_id, subscriber_id)", [DELIVERIES]) as never).insert(audience as never)
        await trx(CAMPAIGNS)
          .where({ id: campaign.id })
          .update({ status: "sending", started_at: new Date(), note: null, updated_at: new Date() })
      }
    })
  }

  async nextToSend(): Promise<Campaign | null> {
    return (await live(this.db(), CAMPAIGNS).where({ status: "sending" }).orderBy("started_at").first()) ?? null
  }

  /** Marked before the e-mail leaves: after a crash it is better to miss one person than to write twice. */
  async claim(campaignId: string, limit: number): Promise<Claimed[]> {
    const rows: { id: string; subscriber_id: string }[] = await live(this.db(), DELIVERIES)
      .whereIn(
        "id",
        live(this.db(), DELIVERIES)
          .select("id")
          .where({ campaign_id: campaignId, status: "queued" })
          // Somebody may have pressed "Pause" a moment ago.
          .whereExists(live(this.db(), CAMPAIGNS).select("id").where({ id: campaignId, status: "sending" }))
          .limit(limit)
          .forUpdate()
          .skipLocked()
      )
      .update({ status: "sending", updated_at: new Date() })
      .returning(["id", "subscriber_id"])
    const people: Subscriber[] = await live(this.db(), SUBSCRIBERS)
      .whereIn("id", rows.map((row) => row.subscriber_id))
      .where({ status: "subscribed" })
    return rows.map((row) => ({ id: row.id, subscriber: people.find((person) => person.id === row.subscriber_id) ?? null }))
  }

  async settle(id: string, values: { status: string; message_id?: string; error?: string | null }): Promise<void> {
    await live(this.db(), DELIVERIES)
      .where({ id })
      // An event of SES may have come first and knows better.
      .where({ status: "sending" })
      .update({
        ...values,
        ...(values.error ? { error: withoutAddresses(values.error) } : {}),
        ...(values.status === "sent" ? { sent_at: new Date() } : {}),
        updated_at: new Date(),
      })
  }

  /** Since `since`, so a campaign that a person resumed is judged by what it sends from then on. */
  async bounces(id: string, since: Date | null): Promise<{ sent: number; bounced: number }> {
    const sent = live(this.db(), DELIVERIES).where({ campaign_id: id }).whereNotNull("sent_at")
    if (since) {
      void sent.where("sent_at", ">", since)
    }
    const [row] = await sent.select(this.db().raw("count(*)::int as sent, count(*) filter (where status = 'bounced')::int as bounced"))
    return row as never
  }

  /** What a stopped server left behind. Nobody knows whether these e-mails went out. */
  async giveUpStale(): Promise<void> {
    await live(this.db(), DELIVERIES)
      .where({ status: "sending" })
      .where("updated_at", "<", ago(5 * 60_000))
      .update({ status: "unknown", updated_at: new Date() })
  }

  async finishIfDone(id: string): Promise<boolean> {
    const open = await live(this.db(), DELIVERIES).where({ campaign_id: id }).whereIn("status", ["queued", "sending"]).first()
    return !open && Boolean(await this.move(id, ["sending"], { status: "sent", finished_at: new Date(), note: null }))
  }

  async stats(ids: string[]): Promise<Record<string, CampaignStats>> {
    const count = (name: string, condition: string) => this.db().raw(`count(*) filter (where ${condition})::int as ${name}`)
    const rows = await live(this.db(), DELIVERIES)
      .select(
        "campaign_id",
        count("recipients", "status <> 'skipped'"),
        count("queued", "status in ('queued', 'sending')"),
        count("sent", "status in ('sent', 'delivered', 'bounced', 'complained')"),
        // A complaint means that it was delivered.
        count("delivered", "status in ('delivered', 'complained')"),
        count("bounced", "status = 'bounced'"),
        count("complained", "status = 'complained'"),
        count("opened", "opened_at is not null"),
        count("clicked", "clicked_at is not null"),
        count("failed", "status = 'failed'"),
        count("unknown", "status = 'unknown'")
      )
      .whereIn("campaign_id", ids)
      .groupBy("campaign_id")
    return Object.fromEntries(rows.map(({ campaign_id, ...stats }: { campaign_id: string } & CampaignStats) => [campaign_id, stats]))
  }

  /** Statuses only move forward: a late "delivered" does not hide a complaint. */
  async record(
    event: { type: "delivered" | "bounced" | "complained" | "failed" | "opened" | "clicked"; error?: string | null },
    where: { id?: string; message_id?: string }
  ): Promise<void> {
    const now = new Date()
    const rows = () => {
      const query = live(this.db(), DELIVERIES)
      return where.id ? query.where({ id: where.id }) : query.where({ message_id: where.message_id ?? "" })
    }
    if (event.type === "opened" || event.type === "clicked") {
      await rows().whereNull("opened_at").update({ opened_at: now, updated_at: now })
      if (event.type === "clicked") {
        await rows().whereNull("clicked_at").update({ clicked_at: now, updated_at: now })
      }
      return
    }
    const before = ["sending", "unknown", "sent", ...(event.type === "delivered" ? [] : ["delivered"])]
    await rows()
      .whereIn("status", before)
      .update({
        status: event.type,
        ...(event.error ? { error: withoutAddresses(event.error) } : {}),
        sent_at: this.db().raw("coalesce(sent_at, now())"),
        ...(where.message_id ? { message_id: where.message_id } : {}),
        updated_at: now,
      })
  }

  async remove(id: string): Promise<void> {
    await this.db().transaction(async (trx) => {
      const removed = await trx(CAMPAIGNS).where({ id }).whereNot({ status: "sending" }).del()
      if (removed) {
        await trx(DELIVERIES).where({ campaign_id: id }).del()
      }
    })
  }
}
