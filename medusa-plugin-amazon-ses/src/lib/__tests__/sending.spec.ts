import { Mailer, SesError, type Email } from "../mailer"
import { Newsletter } from "../newsletter"
import type { Campaign, CampaignStore } from "../store"

jest.mock("node:timers/promises", () => ({ setTimeout: jest.fn(async () => undefined) }))
afterEach(() => jest.restoreAllMocks())

/** A campaign to `count` people kept in memory, and what SES answers to each of them. */
function campaignTo(count: number, answer: (email: Email, index: number) => string | SesError, extra: object = {}) {
  const newsletter = new Newsletter(
    { demo: true, from: "a@b.pl", newsletter: { ratePerSecond: 10 }, ...extra },
    () => {
      throw new Error("No database in this test")
    },
    { info: jest.fn(), warn: jest.fn() }
  )
  let campaign = { id: "nlcmp_1", subject: "Hi", content: "Text", format: "text", status: "sending", note: null } as Campaign
  const rows = Array.from({ length: count }, (_, index) => ({ id: `nldel_${index}`, status: "queued", error: null as string | null }))
  const total = (...statuses: string[]) => rows.filter((row) => statuses.includes(row.status)).length
  const store: Partial<CampaignStore> = {
    giveUpStale: async () => undefined,
    startDue: async () => undefined,
    get: async () => campaign,
    nextToSend: async () => (campaign.status === "sending" ? campaign : null),
    move: async (_, from, values) => (from.includes(campaign.status) ? (campaign = { ...campaign, ...values }) : null),
    claim: async (_, limit) =>
      rows
        .filter((row) => row.status === "queued")
        .slice(0, limit)
        .map((row) => {
          row.status = "sending"
          const index = row.id.split("_")[1]
          return {
            id: row.id,
            subscriber: { id: index, email: `p${index}@b.pl`, status: "subscribed", locale: "pl", customer_id: null, source: null, unsubscribe_token: `tok${index}` },
          }
        }),
    settle: async (id, values) => void Object.assign(rows.find((row) => row.id === id)!, values),
    finishIfDone: async () => !total("queued", "sending") && Boolean((campaign = { ...campaign, status: "sent" })),
    bounces: async () => ({ sent: total("sent", "bounced"), bounced: total("bounced") }),
  }
  Object.assign(newsletter.campaigns, store)
  const emails: Email[] = []
  jest.spyOn(Mailer.prototype, "send").mockImplementation(async (email) => {
    const result = answer(email, emails.push(email) - 1)
    if (result instanceof Error) {
      throw result
    }
    return result
  })
  return { newsletter, rows, total, emails, current: () => campaign, run: () => newsletter.run(Date.now() + 5000) }
}

describe("sending a campaign", () => {
  it("writes to everybody once, with one-click unsubscribing", async () => {
    const test = campaignTo(25, (_, index) => `m${index}`)
    expect(await test.run()).toBe(25)
    expect(new Set(test.emails.map((email) => email.to)).size).toBe(25)
    expect(test.current().status).toBe("sent")
    expect(test.emails[3]).toMatchObject({
      headers: {
        "List-Unsubscribe": "<http://localhost:9000/hooks/newsletter/unsubscribe?token=tok3>",
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
      tags: { delivery: "nldel_3", campaign: "nlcmp_1" },
    })
    expect(test.emails[3].html).toContain("token=tok3")
  })

  it("never repeats an e-mail whose answer was lost", async () => {
    const test = campaignTo(3, (_, index) => (index === 1 ? new SesError("unknown", "timeout") : "m"))
    await test.run()
    await test.run()
    expect(test.emails).toHaveLength(3)
    expect(test.rows.map((row) => row.status)).toEqual(["sent", "unknown", "sent"])
  })

  it("goes on past one wrong address", async () => {
    const test = campaignTo(3, (_, index) => (index === 0 ? new SesError("rejected", "Illegal address") : "m"))
    await test.run()
    expect(test.rows[0]).toMatchObject({ status: "failed", error: "Illegal address" })
    expect(test.current().status).toBe("sent")
  })

  it("waits at the daily limit and finishes later", async () => {
    let full = true
    const test = campaignTo(30, (_, index) => (full && index >= 10 ? new SesError("busy", "Daily quota exceeded") : "m"))
    await test.run()
    expect(test.current()).toMatchObject({ status: "sending", note: "Daily quota exceeded" })
    expect(test.total("queued")).toBe(20)
    full = false
    await test.run()
    expect(test.total("sent")).toBe(30)
    expect(test.current()).toMatchObject({ status: "sent" })
  })

  it("pauses when the account can't send", async () => {
    const test = campaignTo(30, () => new SesError("blocked", "Sending is paused"))
    await test.run()
    expect(test.emails).toHaveLength(10)
    expect(test.current()).toMatchObject({ status: "paused", note: "Sending is paused" })
    expect(test.total("queued")).toBe(30)
  })

  it("pauses when SES stops answering", async () => {
    const test = campaignTo(100, () => new SesError("unknown", "timeout"))
    await test.run()
    expect(test.current()).toMatchObject({ status: "paused" })
    expect(test.emails.length).toBeLessThanOrEqual(10)
  })

  it("pauses when too many addresses bounce", async () => {
    const test = campaignTo(200, () => "m")
    const { settle } = test.newsletter.campaigns
    test.newsletter.campaigns.settle = async (id, values) => settle(id, Number(id.split("_")[1]) % 5 ? values : { ...values, status: "bounced" })
    await test.run()
    expect(test.current().status).toBe("paused")
    expect(test.current().note).toMatch(/bounced/)
    expect(test.emails.length).toBeLessThan(100)
  })

  it("never repeats an e-mail that the database failed to record", async () => {
    const test = campaignTo(3, () => "m")
    const { settle } = test.newsletter.campaigns
    test.newsletter.campaigns.settle = async (id, values) => {
      if (id === "nldel_1" && test.emails.length <= 3) {
        // As Postgres answers when it is restarted; the same code from SES would mean "not sent".
        throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })
      }
      return settle(id, values)
    }
    await expect(test.run()).rejects.toThrow("ECONNREFUSED")
    expect(test.rows.map((row) => row.status)).toEqual(["sent", "sending", "sent"])
    await test.run()
    expect(test.emails).toHaveLength(3)
  })

  it("leaves a part of the daily limit for other e-mails", async () => {
    const test = campaignTo(30, () => "m")
    const account = { production: true, sending: true, daily: 200, sentToday: 165, perSecond: 14 }
    jest.spyOn(Mailer.prototype, "account").mockImplementation(async () => account)
    await test.run()
    expect(test.emails).toHaveLength(15)
    expect(test.current()).toMatchObject({ status: "sending", note: expect.stringMatching(/daily limit/) })
    account.sentToday = 0
    await test.run()
    expect(test.current()).toMatchObject({ status: "sent" })
  })

  it("stops when it loses the lock", async () => {
    const test = campaignTo(30, () => "m")
    const lock = new AbortController()
    const { settle } = test.newsletter.campaigns
    test.newsletter.campaigns.settle = async (id, values) => (lock.abort(), settle(id, values))
    await test.newsletter.run(Date.now() + 5000, lock.signal)
    expect(test.emails).toHaveLength(10)
  })

  it("sends no campaign whose unsubscribe link can't work", async () => {
    const live = { demo: false, region: "eu-central-1", accessKeyId: "a", secretAccessKey: "b" }
    const test = campaignTo(3, () => "m", live)
    await test.run()
    expect(test.emails).toHaveLength(0)
    expect(test.current()).toMatchObject({ status: "paused", note: expect.stringMatching(/backendUrl/) })
    expect(campaignTo(0, () => "m", { ...live, backendUrl: "https://api.shop.pl" }).newsletter.campaignProblem).toBeNull()
  })

  it("leads to the pages of the storefront when it has them", () => {
    const { newsletter } = campaignTo(0, () => "m", { newsletter: { unsubscribeUrl: "https://shop.pl/{locale}/newsletter/out?a=1" } })
    expect(newsletter.link("unsubscribe", "t", "pl")).toBe("https://shop.pl/pl/newsletter/out?a=1&token=t")
    expect(newsletter.link("confirm", "t", "pl")).toBe("http://localhost:9000/hooks/newsletter/confirm?token=t")
  })
})
