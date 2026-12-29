import type { Knex } from "@medusajs/framework/mikro-orm/knex"
import { FurgonetkaClient, type Point, type Price } from "./client"
import { ConnectionStore, type ConnectionStatus } from "./connection"
import { demoFetch } from "./demo"
import { FurgonetkaError } from "./errors"
import { parseOptions, type FurgonetkaOptions } from "./options"
import type { PackagePayload } from "./payload"
import { resolveServiceId, type AccountService, type ServiceChoice } from "./services"

const MINUTE = 60_000
/** A customer waits for these answers in the checkout, so they can't take as long as buying a label. */
const CHECKOUT_PATIENCE_MS = 8000

export function inCheckout<T>(work: Promise<T>, patience = CHECKOUT_PATIENCE_MS): Promise<T> {
  let timer: NodeJS.Timeout
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new FurgonetkaError("unknown_outcome", "Furgonetka is not answering")), patience)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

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

  async status(): Promise<ConnectionStatus> {
    if (!this.enabled) {
      return { connected: false, company_id: null, company: null, connected_at: null }
    }
    return this.options.demo
      ? { connected: true, company_id: null, company: "Demo", connected_at: null }
      : this.connection.status()
  }

  /** Where new shipments are made. A package number means nothing in another environment or account. */
  async home(): Promise<{ environment: string; company_id: string | null }> {
    return {
      environment: this.options.demo ? "demo" : this.options.environment,
      company_id: (await this.status()).company_id,
    }
  }

  /** Why this shipment can't be touched through the current connection, or `null` when it can. */
  async foreign(shipment: { environment: string; company_id: string | null }): Promise<string | null> {
    const { environment, company_id } = await this.home()
    if (shipment.environment !== environment) {
      return `This shipment was made in another environment (${shipment.environment}), and now the plugin works in ${environment}`
    }
    return shipment.company_id && company_id && shipment.company_id !== company_id
      ? "This shipment was made in another Furgonetka account than the one connected now"
      : null
  }

  async assertOwn(shipment: { environment: string; company_id: string | null }): Promise<void> {
    const problem = await this.foreign(shipment)
    if (problem) {
      throw new FurgonetkaError("rejected", problem)
    }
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
