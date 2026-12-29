import type { Knex } from "@medusajs/framework/mikro-orm/knex"
import { FurgonetkaClient, type Point, type Price } from "./client"
import { ConnectionStore } from "./connection"
import { demoFetch } from "./demo"
import { FurgonetkaError } from "./errors"
import { parseOptions, type FurgonetkaOptions } from "./options"
import type { PackagePayload } from "./payload"
import { resolveServiceId, type AccountService, type ServiceChoice } from "./services"

const MINUTE = 60_000

/** A small cache of answers that many shoppers ask for: points, prices and the list of services. */
class Memo {
  private readonly entries = new Map<string, { until: number; value: Promise<unknown> }>()

  get<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key)
    if (hit && hit.until > Date.now()) {
      return hit.value as Promise<T>
    }
    const value = load()
    this.entries.delete(key)
    this.entries.set(key, { until: Date.now() + ttl, value })
    value.catch(() => this.entries.delete(key))
    if (this.entries.size > 500) {
      this.entries.delete(this.entries.keys().next().value!)
    }
    return value
  }

  clear() {
    this.entries.clear()
  }
}

/** Everything both the plugin's module and its fulfillment provider need. */
export class FurgonetkaCore {
  readonly problem: string | null
  private readonly parsed: FurgonetkaOptions | null
  private readonly api: FurgonetkaClient | null = null
  private readonly store: ConnectionStore | null = null
  private readonly memo = new Memo()

  constructor(
    options: unknown,
    readonly db: () => Knex
  ) {
    const result = parseOptions(options)
    this.problem = result.problem ?? null
    this.parsed = result.options ?? null
    if (!result.options) {
      return
    }
    const parsed = result.options
    const store = new ConnectionStore(db, parsed)
    this.store = store
    this.api = new FurgonetkaClient(
      parsed,
      (renew) => (parsed.demo ? Promise.resolve("demo") : store.token(this.client, renew)),
      parsed.demo ? demoFetch : undefined
    )
  }

  get enabled() {
    return Boolean(this.parsed)
  }

  get options(): FurgonetkaOptions {
    return this.parsed ?? this.disabled()
  }

  get client(): FurgonetkaClient {
    return this.api ?? this.disabled()
  }

  get connection(): ConnectionStore {
    return this.store ?? this.disabled()
  }

  private disabled(): never {
    throw new FurgonetkaError("disabled", `The Furgonetka plugin is off: ${this.problem}`)
  }

  /* Sign-in */

  get redirectUri() {
    return new URL("/hooks/furgonetka/oauth/callback", this.options.backendUrl).toString()
  }

  async signInUrl(): Promise<string> {
    return this.client.authorizationUrl(await this.connection.startSignIn(), this.redirectUri)
  }

  async completeSignIn(code: string, state: string): Promise<void> {
    if (!(await this.connection.claimSignIn(state))) {
      throw new FurgonetkaError("not_connected", "This sign-in has expired. Start it again")
    }
    // The code is valid for 30 seconds, so it is used before anything else.
    const tokens = await this.client.exchangeCode(code, this.redirectUri)
    const company = await this.client.company(tokens.access_token).catch(() => null)
    await this.connection.save(tokens, company)
    this.memo.clear()
  }

  async disconnect(): Promise<void> {
    await this.connection.disconnect()
    this.memo.clear()
  }

  async status(): Promise<{ connected: boolean; company: string | null; connected_at: Date | null }> {
    if (!this.enabled) {
      return { connected: false, company: null, connected_at: null }
    }
    return this.options.demo
      ? { connected: true, company: "Demo", connected_at: null }
      : this.connection.status()
  }

  /* Services, points and prices */

  services(): Promise<AccountService[]> {
    return this.memo.get("services", 10 * MINUTE, () => this.client.services())
  }

  /** `null` when no account is connected yet, which is not an error while a shop is being set up. */
  async servicesIfConnected(): Promise<AccountService[] | null> {
    try {
      return await this.services()
    } catch (error) {
      if (error instanceof FurgonetkaError && ["not_connected", "unauthorized"].includes(error.code)) {
        return null
      }
      throw error
    }
  }

  async serviceId(choice: ServiceChoice): Promise<number> {
    const id = resolveServiceId(choice, await this.services())
    if (!id) {
      throw new FurgonetkaError("rejected", `Your Furgonetka account has no "${choice.service}" service`)
    }
    return id
  }

  points(input: Parameters<FurgonetkaClient["points"]>[0]): Promise<Point[]> {
    return this.memo.get(`points:${JSON.stringify(input)}`, 10 * MINUTE, () => this.client.points(input))
  }

  async point(service: string, code: string): Promise<Point | null> {
    const found = await this.points({ services: [service], code })
    return found.find((entry) => entry.code.toUpperCase() === code.toUpperCase()) ?? null
  }

  async price(payload: PackagePayload, choice: ServiceChoice): Promise<Price> {
    const services = await this.servicesIfConnected()
    const service = { id: services && resolveServiceId(choice, services), code: choice.service }
    return this.memo.get(`price:${JSON.stringify([service, payload])}`, 5 * MINUTE, () =>
      this.client.price(payload, service)
    )
  }
}
