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
  note: string | null
}

const CONFIRM_LIFETIME_MS = 3 * 24 * 3600_000
/** One confirmation per address in this time, however often the form is sent. */
const CONFIRM_PAUSE_MS = 10 * 60_000
const FORGET_PENDING_MS = 30 * 24 * 3600_000

/** The indexes cover only rows that are not deleted, so every query has to say that it wants those. */
const live = (db: Knex, table: string): Knex.QueryBuilder => db(table).whereNull("deleted_at")

const hash = (value: string) => createHash("sha256").update(value).digest("hex")
const token = () => randomBytes(32).toString("base64url")
const newId = (prefix: string) => `${prefix}_${randomUUID().replaceAll("-", "")}`
const ago = (ms: number) => new Date(Date.now() - ms)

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
   */
  async request(input: SubscribeInput, confirmed: boolean): Promise<{ subscriber: Subscriber; changed: boolean }> {
    const now = new Date()
    const consent = {
      // A second try without them must not wipe the proof.
      ...(input.source ? { source: input.source } : {}),
      ...(input.consent_text ? { consent_text: input.consent_text } : {}),
      consented_at: now,
      ...(normalizeLocale(input.locale) ? { locale: normalizeLocale(input.locale) } : {}),
      ...(input.customer_id ? { customer_id: input.customer_id } : {}),
      ...(confirmed ? { status: "subscribed", unsubscribed_at: null } : {}),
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
    const [updated] = await this.table
      .where({ email })
      .whereNot({ status: "subscribed" })
      .update({ ...consent, updated_at: now })
      .returning("*")
    return updated
      ? { subscriber: updated, changed: true }
      : { subscriber: (await this.byEmail(email))!, changed: false }
  }

  /** A fresh token for the confirmation, or `null` when one was sent a moment ago or it is not needed. */
  async issueConfirmation(id: string, perHour: number): Promise<{ subscriber: Subscriber; token: string } | "too_many" | null> {
    const [{ count }] = await live(this.db(), SUBSCRIBERS).where("confirm_sent_at", ">", ago(3600_000)).count()
    if (Number(count) >= perHour) {
      return "too_many"
    }
    const value = token()
    const [row] = await this.table
      .where({ id })
      .whereNot({ status: "subscribed" })
      .where((query) => query.whereNull("confirm_sent_at").orWhere("confirm_sent_at", "<", ago(CONFIRM_PAUSE_MS)))
      .update({
        confirm_hash: hash(value),
        confirm_expires_at: new Date(Date.now() + CONFIRM_LIFETIME_MS),
        confirm_sent_at: new Date(),
        updated_at: new Date(),
      })
      .returning("*")
    return row ? { subscriber: row, token: value } : null
  }

  /** After an e-mail that surely did not go out, so the next try is not held back. */
  async withdrawConfirmation(id: string): Promise<void> {
    await this.table.where({ id }).update({ confirm_sent_at: null, confirm_hash: null })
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
      .whereNot({ status: "subscribed" })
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
      .update({ status: "unsubscribed", unsubscribed_at: new Date(), confirm_hash: null, updated_at: new Date() })
      .returning("*")
    if (row) {
      return { subscriber: row, changed: true }
    }
    // A link waiting in the mailbox must not bring the person back either.
    await this.table.where(where).update({ confirm_hash: null })
    const known = await this.table.where(where).first()
    return known ? { subscriber: known, changed: false } : null
  }

  /** After a hard bounce or a complaint, whatever e-mail of the shop caused it. */
  async block(emails: string[], status: "bounced" | "complained"): Promise<void> {
    await this.table
      .whereIn("email", emails.map(normalizeEmail))
      .whereNot({ status: "complained" })
      .update({ status, unsubscribed_at: new Date(), confirm_hash: null, updated_at: new Date() })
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
        live(this.db(), DELIVERIES).select("id").where({ campaign_id: campaignId, status: "queued" }).limit(limit).forUpdate().skipLocked()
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
      .update({ ...values, ...(values.status === "sent" ? { sent_at: new Date() } : {}), updated_at: new Date() })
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
        ...(event.error ? { error: event.error } : {}),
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
