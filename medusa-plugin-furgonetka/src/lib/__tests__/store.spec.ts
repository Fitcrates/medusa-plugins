import { randomUUID } from "node:crypto"
import { readdirSync } from "node:fs"
import { join } from "node:path"
import { knex, type Knex } from "@medusajs/framework/mikro-orm/knex"
import { ShipmentStore, type Shipment } from "../shipments"

const TABLE = "furgonetka_shipment"
/** Needs a real Postgres, because the queries are what is tested: TEST_DATABASE_URL=postgres://… npm test */
const url = process.env.TEST_DATABASE_URL
const withDatabase = url ? describe : describe.skip

withDatabase("in Postgres", () => {
  const schema = `fg_test_${randomUUID().slice(0, 8)}`
  let db: Knex
  let store: ShipmentStore

  beforeAll(async () => {
    db = knex({ client: "pg", connection: url, searchPath: [schema] })
    await db.raw(`create schema ${schema}`)
    const folder = join(__dirname, "../../modules/furgonetka/migrations")
    for (const file of readdirSync(folder).filter((name) => /^Migration.*\.ts$/.test(name)).sort()) {
      const [Migration] = Object.values(require(join(folder, file))) as (new (...args: unknown[]) => { up(): Promise<void>; getQueries(): string[] })[]
      const migration = new Migration()
      await migration.up()
      for (const query of migration.getQueries()) {
        await db.raw(query)
      }
    }
    store = new ShipmentStore(() => db)
  })
  afterAll(async () => {
    await db.raw(`drop schema ${schema} cascade`)
    await db.destroy()
  })
  beforeEach(() => db.raw(`truncate ${TABLE}`))

  const add = (id: string, values: Partial<Shipment> & { updated_at?: Date } = {}) =>
    db(TABLE).insert({
      id,
      fulfillment_id: `ful_${id}`,
      order_id: "order_1",
      environment: "production",
      company_id: "c1",
      status: "ordered",
      service: "dpd",
      delivery: "address",
      parcels: "[]",
      package_id: "1",
      ...values,
    } as never)
  const home = { environment: "production", company_id: "c1" }

  it("lets one action at a time work on a shipment", async () => {
    await add("a")
    let running = 0
    let most = 0
    const work = () =>
      store.exclusive("a", async () => {
        most = Math.max(most, ++running)
        await new Promise((done) => setTimeout(done, 100))
        running--
      })
    await Promise.all([work(), work(), work()])
    expect(most).toBe(1)
  })

  it("keeps a new shipment for the one who made it", async () => {
    const reserved = store.reserve()
    await add("a", reserved as Partial<Shipment>)
    await expect(store.exclusive("a", async () => 1, 0)).rejects.toThrow(/not finished/)
    expect(await store.exclusive("a", async (row) => row.id, 0, reserved.busy_token)).toBe("a")
    expect(await store.exclusive("a", async (row) => row.id, 0)).toBe("a")
  })

  it("doesn't wait when told so, and gives the shipment back after an error", async () => {
    await add("a")
    await store.exclusive("a", async () => {
      await expect(store.exclusive("a", async () => 1, 0)).rejects.toThrow(/not finished/)
    })
    await expect(store.exclusive("a", async () => Promise.reject(new Error("broken")))).rejects.toThrow("broken")
    expect(await store.exclusive("a", async (row) => row.id, 0)).toBe("a")
    await expect(store.exclusive("none", async () => 1)).rejects.toMatchObject({ code: "not_found" })
  })

  it("frees a shipment that a crashed server was holding", async () => {
    await add("a")
    await db(TABLE).update({ busy_token: "x", busy_until: new Date(Date.now() - 1000) })
    expect(await store.exclusive("a", async () => "done", 0)).toBe("done")
  })

  it("checks what can still change, and only in the connected account", async () => {
    const now = new Date()
    await add("ordered")
    await add("ordering", { status: "ordering", synced_at: now })
    await add("draft", { status: "draft" })
    await add("edited", { status: "problem" })
    await add("no-package", { status: "problem", package_id: null })
    await add("fresh", { synced_at: now })
    await add("told", { status: "delivered", applied_status: "delivered" })
    await add("untold", { status: "delivered" })
    await add("canceled", { status: "canceled" })
    await add("sandbox", { environment: "sandbox" })
    await add("other", { company_id: "c2" })
    await add("unknown", { company_id: null })
    const ids = async (at: typeof home | { environment: string; company_id: null }) =>
      (await store.due(50, new Date(Date.now() - 1000), at)).map((row) => row.id).sort()
    expect(await ids(home)).toEqual(["draft", "edited", "ordered", "ordering", "unknown", "untold"])
    expect(await ids({ environment: "sandbox", company_id: null })).toEqual(["sandbox"])
  })

  it("puts a shipment that was tried at the end of the line", async () => {
    await add("a")
    await add("b", { synced_at: new Date(Date.now() - 3600_000) })
    await store.touch("a")
    expect((await store.due(1, new Date(Date.now() + 1000), home))[0].id).toBe("b")
  })
})
