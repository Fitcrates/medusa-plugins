import { randomUUID } from "node:crypto"
import { readdirSync } from "node:fs"
import { join } from "node:path"
import { knex, type Knex } from "@medusajs/framework/mikro-orm/knex"
import { CampaignStore, CAMPAIGNS, DELIVERIES, SUBSCRIBERS, SubscriberStore } from "../store"

/** Needs a real Postgres, because the queries are what is tested: TEST_DATABASE_URL=postgres://… npm test */
const url = process.env.TEST_DATABASE_URL
const withDatabase = url ? describe : describe.skip

withDatabase("in Postgres", () => {
  const schema = `nl_test_${randomUUID().slice(0, 8)}`
  let db: Knex
  let people: SubscriberStore
  let campaigns: CampaignStore

  beforeAll(async () => {
    db = knex({ client: "pg", connection: url, searchPath: [schema] })
    await db.raw(`create schema ${schema}`)
    const folder = join(__dirname, "../../modules/ses-newsletter/migrations")
    for (const file of readdirSync(folder).filter((name) => /^Migration.*\.ts$/.test(name)).sort()) {
      const [Migration] = Object.values(require(join(folder, file))) as (new (...args: unknown[]) => { up(): Promise<void>; getQueries(): string[] })[]
      const migration = new Migration()
      await migration.up()
      for (const query of migration.getQueries()) {
        await db.raw(query)
      }
    }
    people = new SubscriberStore(() => db)
    campaigns = new CampaignStore(() => db)
  })
  afterAll(async () => {
    await db.raw(`drop schema ${schema} cascade`)
    await db.destroy()
  })
  beforeEach(() => db.raw(`truncate ${SUBSCRIBERS}, ${CAMPAIGNS}, ${DELIVERIES}`))

  const email = "anna@example.com"
  const row = () => db(SUBSCRIBERS).where({ email }).first()
  const issue = async (id: string) => {
    const issued = await people.issueConfirmation(id, 100)
    if (!issued || issued === "too_many") {
      throw new Error(`Nothing issued: ${issued}`)
    }
    return issued.token
  }

  describe("sign-up", () => {
    it("confirms exactly the words that came with the link", async () => {
      const { subscriber } = await people.request({ email, consent_text: "first", source: "footer" }, false)
      const first = await issue(subscriber.id)
      // Somebody else types the same address while the link is in the mailbox.
      expect((await people.request({ email, consent_text: "second", source: "popup", customer_id: "cus_x" }, false)).changed).toBe(false)
      expect(await row()).toMatchObject({ consent_text: "first", source: "footer", customer_id: null })

      await db(SUBSCRIBERS).update({ confirm_sent_at: new Date(Date.now() - 3600_000) })
      expect((await people.request({ email, consent_text: "second" }, false)).changed).toBe(true)
      const second = await issue(subscriber.id)
      expect(await people.confirm(first)).toBeNull()
      expect((await people.confirm(second))?.changed).toBe(true)
      expect(await row()).toMatchObject({ status: "subscribed", consent_text: "second", source: null })
      expect((await people.confirm(second))?.changed).toBe(false)
    })

    it("sends one confirmation, however often the form is sent", async () => {
      const all = await Promise.all(Array.from({ length: 10 }, () => people.request({ email }, false)))
      const issued = await Promise.all(all.map(({ subscriber }) => people.issueConfirmation(subscriber.id, 100)))
      expect(issued.filter(Boolean)).toHaveLength(1)
    })

    it("keeps the hourly limit for many sign-ups at once, and the rest waits", async () => {
      const all = await Promise.all(Array.from({ length: 12 }, (_, i) => people.request({ email: `p${i}@example.com` }, false)))
      const issued = await Promise.all(all.map(({ subscriber }) => people.issueConfirmation(subscriber.id, 5)))
      expect(issued.filter((entry) => entry && entry !== "too_many")).toHaveLength(5)
      expect(await people.waitingForConfirmation(50)).toHaveLength(7)
    })

    it("puts a confirmation that did not go out back in the queue", async () => {
      const { subscriber } = await people.request({ email }, false)
      const token = await issue(subscriber.id)
      expect(await people.waitingForConfirmation(50)).toEqual([])
      await people.requeueConfirmation(token)
      expect(await people.waitingForConfirmation(50)).toEqual([subscriber.id])
      expect(await people.confirm(token)).toBeNull()
      expect((await people.confirm(await issue(subscriber.id)))?.changed).toBe(true)
    })

    it("does not bring back somebody who unsubscribed while a link was waiting", async () => {
      const { subscriber } = await people.request({ email }, false)
      const token = await issue(subscriber.id)
      await people.unsubscribe({ id: subscriber.id })
      expect(await people.confirm(token)).toBeNull()
      expect(await people.import([{ email }], "import")).toBe(0)
      expect((await row()).status).toBe("unsubscribed")
    })
  })

  describe("blocked addresses", () => {
    it.each(["bounced", "complained"] as const)("come back after %s only when a person allows it", async (status) => {
      const { subscriber } = await people.request({ email }, false)
      const token = await issue(subscriber.id)
      await people.block([email.toUpperCase()], status)
      expect((await people.request({ email }, false)).changed).toBe(false)
      expect((await people.request({ email }, true)).changed).toBe(false)
      expect(await people.confirm(token)).toBeNull()
      expect(await people.waitingForConfirmation(50)).toEqual([])
      expect((await row()).status).toBe(status)

      expect(await people.unblock(subscriber.id)).toBe(true)
      expect(await people.unblock(subscriber.id)).toBe(false)
      expect((await row()).status).toBe("unsubscribed")
      await people.request({ email }, false)
      expect((await people.confirm(await issue(subscriber.id)))?.changed).toBe(true)
    })

    it("ignores an event from before the person subscribed", async () => {
      await people.request({ email }, true)
      await people.block([email], "bounced", new Date(Date.now() - 24 * 3600_000))
      expect((await row()).status).toBe("subscribed")
      await people.block([email], "bounced", new Date())
      expect((await row()).status).toBe("bounced")
    })
  })

  describe("campaigns", () => {
    const start = async (count: number) => {
      await people.import(Array.from({ length: count }, (_, i) => ({ email: `p${i}@example.com`, locale: i % 2 ? "pl" : "en" })), "import")
      await db(CAMPAIGNS).insert({ id: "nlcmp_1", subject: "Hi", content: "x", status: "scheduled", scheduled_at: new Date(Date.now() - 1000) })
      await campaigns.startDue()
    }

    it("fixes the list once and gives nobody to two servers", async () => {
      await start(40)
      await campaigns.startDue()
      await people.import([{ email: "late@example.com" }], "import")
      const batches = await Promise.all(Array.from({ length: 6 }, () => campaigns.claim("nlcmp_1", 10)))
      const ids = batches.flat().map((entry) => entry.id)
      expect(new Set(ids).size).toBe(ids.length)
      const rest = await campaigns.claim("nlcmp_1", 100)
      expect(ids.length + rest.length).toBe(40)
    })

    it("claims nothing after a pause and skips people who have just left", async () => {
      await start(4)
      await people.unsubscribe({ id: (await people.byEmail("p1@example.com"))!.id })
      const batch = await campaigns.claim("nlcmp_1", 3)
      expect(batch.filter((entry) => !entry.subscriber).length).toBeLessThanOrEqual(1)
      await campaigns.move("nlcmp_1", ["sending"], { status: "paused" })
      expect(await campaigns.claim("nlcmp_1", 3)).toEqual([])
    })

    it("keeps what an event said before the answer came, without addresses", async () => {
      await start(2)
      const [a, b] = await campaigns.claim("nlcmp_1", 2)
      await campaigns.record({ type: "bounced", error: "General 5.1.1" }, { id: a.id, message_id: "m1" })
      await campaigns.settle(a.id, { status: "sent", message_id: "m1" })
      await campaigns.settle(b.id, { status: "failed", error: "Illegal address <p1@example.com>" })
      expect(await db(DELIVERIES).where({ id: a.id }).first()).toMatchObject({ status: "bounced", error: "General 5.1.1" })
      expect((await db(DELIVERIES).where({ id: b.id }).first()).error).toBe("Illegal address <[address]>")
      expect(await campaigns.finishIfDone("nlcmp_1")).toBe(true)
    })

    it("judges a resumed campaign by what it sent since", async () => {
      await start(4)
      for (const { id } of await campaigns.claim("nlcmp_1", 2)) {
        await campaigns.record({ type: "bounced" }, { id })
      }
      expect(await campaigns.bounces("nlcmp_1", null)).toEqual({ sent: 2, bounced: 2 })
      const resumed = new Date()
      await new Promise((done) => setTimeout(done, 20))
      const [next] = await campaigns.claim("nlcmp_1", 1)
      await campaigns.settle(next.id, { status: "sent", message_id: "m" })
      expect(await campaigns.bounces("nlcmp_1", resumed)).toEqual({ sent: 1, bounced: 0 })
    })

    it("never sends again what a stopped server left", async () => {
      await start(1)
      await campaigns.claim("nlcmp_1", 1)
      await db(DELIVERIES).update({ updated_at: new Date(Date.now() - 600_000) })
      await campaigns.giveUpStale()
      expect(await campaigns.claim("nlcmp_1", 1)).toEqual([])
      expect((await db(DELIVERIES).first()).status).toBe("unknown")
    })
  })
})
