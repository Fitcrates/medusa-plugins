import { FurgonetkaClient } from "../client"
import { FurgonetkaCore } from "../core"
import { shipments, ShipmentStore, type Shipment } from "../shipments"

type Answer = { status?: number; body?: unknown } | Error

export type Call = { method: string; path: string; headers: Record<string, string>; body: any }

/** Stands in for Furgonetka: answers by "METHOD /path", the last answer of a list repeats. */
export function fakeApi(answers: Record<string, Answer | Answer[]>) {
  const calls: Call[] = []
  const fetchImpl = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input)
    const method = init.method ?? "GET"
    const text = typeof init.body === "string" ? init.body : ""
    calls.push({
      method,
      path: url.pathname + url.search,
      headers: init.headers as Record<string, string>,
      body: text.startsWith("{") ? JSON.parse(text) : text,
    })
    const key = Object.keys(answers).find((entry) => new RegExp(`^${entry.replace(/\*/g, "[^/]+")}$`).test(`${method} ${url.pathname}`))
    if (!key) {
      throw new Error(`Unexpected call: ${method} ${url.pathname}`)
    }
    const entry = answers[key]
    const answer = Array.isArray(entry) ? (entry.length > 1 ? entry.shift()! : entry[0]) : entry
    if (answer instanceof Error) {
      throw answer
    }
    const { status = 200, body } = answer
    return new Response(status === 204 ? null : body instanceof Buffer ? new Uint8Array(body) : JSON.stringify(body ?? {}), { status })
  }) as typeof fetch
  return { fetchImpl, calls, sent: (method: string, path: string) => calls.filter((call) => call.method === method && call.path.startsWith(path)) }
}

const OPTIONS = { clientId: "id", clientSecret: "secret", environment: "sandbox", timeoutMs: 2000 } as const

export const fakeClient = (api: ReturnType<typeof fakeApi>, token = async () => "token") =>
  new FurgonetkaClient(OPTIONS, token, api.fetchImpl)

/** The core with a fake API and one shipment kept in memory instead of the database. */
export function fakeShop(api: ReturnType<typeof fakeApi>, shipment: Partial<Shipment>) {
  const core = new FurgonetkaCore(OPTIONS, () => {
    throw new Error("No database in this test")
  })
  Object.assign(core, { api: fakeClient(api), store: { status: async () => ({ connected: true, company_id: "c1" }) } })
  let row = {
    id: "fgship_1",
    fulfillment_id: "ful_1",
    order_id: "order_1",
    environment: "sandbox",
    company_id: "c1",
    status: "draft",
    service: "inpost",
    package_id: "77",
    order_uuid: null,
    order_sent_at: null,
    cancel_uuid: null,
    cancel_requested_at: null,
    price_gross: 15,
    tracking: null,
    error: null,
    issues: null,
    ...shipment,
  } as Shipment
  jest.spyOn(ShipmentStore.prototype, "find").mockImplementation(async () => ({ ...row }))
  jest.spyOn(ShipmentStore.prototype, "move").mockImplementation(async (_, from, values) => {
    if (!from.includes(row.status)) {
      return null
    }
    row = { ...row, ...values }
    return { ...row }
  })
  jest.spyOn(ShipmentStore.prototype, "exclusive").mockImplementation(async (_, action) => action({ ...row }))
  jest.spyOn(ShipmentStore.prototype, "requestCancel").mockImplementation(async () => {
    row = { ...row, cancel_requested_at: row.cancel_requested_at ?? new Date() }
  })
  return { core, store: shipments(core), current: () => row }
}
