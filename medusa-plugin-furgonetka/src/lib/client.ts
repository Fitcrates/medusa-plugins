import { setTimeout as sleep } from "node:timers/promises"
import { FurgonetkaError, type Issue } from "./errors"
import type { FurgonetkaOptions } from "./options"
import type { PackagePayload } from "./payload"
import type { AccountService } from "./services"

export const HOSTS = {
  production: "https://api.furgonetka.pl",
  sandbox: "https://api.sandbox.furgonetka.pl",
} as const

const V1 = "application/vnd.furgonetka.v1+json"
const V2 = "application/vnd.furgonetka.v2+json"

export type Tokens = { access_token: string; refresh_token: string; expires_at: Date }

export type Price = { gross: number; net: number | null; info: string | null }

export type RemotePackage = {
  id: string
  state: string
  price: Price | null
  parcels: { number: string | null; state: string | null; description: string | null; url: string | null }[]
}

export type CommandStatus = { status: "pending" | "successful" | "error"; packageIds: string[]; issues: Issue[] }

export type Point = {
  code: string
  name: string
  service: string
  type: "parcel_machine" | "service_point"
  description: string | null
  street: string
  postcode: string
  city: string
  country_code: string
  latitude: number
  longitude: number
  distance: number | null
  cod: boolean
  opening_hours: Record<string, { start_hour: string; end_hour: string }> | null
}

/** Not a mistake: Furgonetka is asking the carrier about the postcode and will know in a moment. */
const STILL_CHECKING = "apiCall"

/** Gives the token to send; `refresh` asks for a new one after the old was refused. */
export type TokenSource = (refresh?: boolean) => Promise<string>

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "DELETE"
  body?: unknown
  version?: 1 | 2
  /** `optional`: works without an account too, but prices then come from the public list. */
  auth?: "required" | "optional" | "none"
}

/* eslint-disable @typescript-eslint/no-explicit-any -- the API's answers, read field by field below */
export class FurgonetkaClient {
  private readonly host: string

  constructor(
    private readonly options: Pick<FurgonetkaOptions, "environment" | "clientId" | "clientSecret" | "timeoutMs">,
    private readonly token: TokenSource,
    private readonly fetchImpl: typeof fetch = fetch
  ) {
    this.host = HOSTS[options.environment]
  }

  /* Sign-in */

  authorizationUrl(state: string, redirectUri: string): string {
    const query = new URLSearchParams({
      response_type: "code",
      client_id: this.options.clientId ?? "",
      redirect_uri: redirectUri,
      scope: "api",
      state,
    })
    return `${this.host}/oauth/authorize?${query}`
  }

  exchangeCode(code: string, redirectUri: string): Promise<Tokens> {
    return this.requestTokens({ grant_type: "authorization_code", code, redirect_uri: redirectUri })
  }

  refreshTokens(refreshToken: string): Promise<Tokens> {
    return this.requestTokens({ grant_type: "refresh_token", refresh_token: refreshToken })
  }

  private async requestTokens(form: Record<string, string>): Promise<Tokens> {
    const basic = Buffer.from(`${this.options.clientId}:${this.options.clientSecret}`).toString("base64")
    const response = await this.send("/oauth/token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(form).toString(),
    })
    const data: any = await response.json().catch(() => null)
    // Never put this answer in an error: it can hold a token.
    if (response.status === 400 || response.status === 401) {
      throw new FurgonetkaError("not_connected", "Furgonetka refused the sign-in. Connect the account again")
    }
    if (response.status === 429) {
      throw new FurgonetkaError("rate_limited", "Too many requests to Furgonetka, try again in a moment")
    }
    // Only a clear refusal above may end the connection; anything else is a passing problem.
    if (!response.ok || !data?.access_token || !data.refresh_token) {
      throw new FurgonetkaError("unknown_outcome", "Furgonetka's sign-in is not answering")
    }
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: new Date(Date.now() + Number(data.expires_in ?? 3600) * 1000),
    }
  }

  /* Account */

  async company(token: string): Promise<{ id: string; name: string } | null> {
    const response = await this.send("/account/companies", {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    })
    const data: any = response.ok ? await response.json().catch(() => null) : null
    const current = data?.companies?.find((entry: any) => entry.actual) ?? data?.companies?.[0]
    return current ? { id: String(current.company_id), name: String(current.name ?? "") } : null
  }

  async services(): Promise<AccountService[]> {
    const data = await this.request("/account/services")
    return (data?.services ?? [])
      .filter((entry: any) => Number.isInteger(entry?.id) && entry.service)
      .map((entry: any) => ({
        id: entry.id,
        service: String(entry.service),
        name: String(entry.name ?? entry.service),
        owner: entry.owner === "client" ? "client" : "furgonetka",
      }))
  }

  /* Points and prices: public, so a shop can show them before the account is connected */

  async points(input: {
    services: string[]
    search?: string
    latitude?: number
    longitude?: number
    code?: string
    cod?: boolean
    countries?: string[]
    limit?: number
  }): Promise<Point[]> {
    const data = await this.request("/points/map", {
      method: "POST",
      auth: "none",
      body: {
        location:
          input.latitude !== undefined && input.longitude !== undefined
            ? { coordinates: { latitude: input.latitude, longitude: input.longitude } }
            : { search_phrase: input.code ?? input.search },
        filters: {
          services: input.services,
          ...(input.code ? { point_id: input.code } : {}),
          point_types: ["delivery_points", ...(input.cod ? ["cod_only"] : [])],
          ...(input.countries?.length ? { country_codes: input.countries } : {}),
          limit: input.limit ?? 20,
        },
      },
    })
    const phrase = (input.code ?? input.search)?.trim().toUpperCase()
    return (data?.points ?? [])
      .filter((entry: any) => entry?.code && entry.active !== false && entry.is_delivery_point !== false)
      .slice(0, input.limit ?? 20)
      .map((entry: any) => ({
        code: String(entry.code),
        name: String(entry.name ?? entry.code),
        service: String(entry.service),
        type: entry.service_type === "parcel_machine" ? "parcel_machine" : "service_point",
        description: entry.description || null,
        street: [entry.address?.street, entry.address?.house_number].filter(Boolean).join(" "),
        postcode: String(entry.address?.postcode ?? ""),
        city: String(entry.address?.city ?? ""),
        country_code: String(entry.address?.country_code ?? "PL"),
        latitude: Number(entry.coordinates?.latitude),
        longitude: Number(entry.coordinates?.longitude),
        // Found by its code, a point is measured from a place nobody asked about.
        distance: String(entry.code).toUpperCase() === phrase ? null : (entry.distance ?? null),
        cod: Boolean(entry.cod),
        opening_hours: entry.opening_hours ?? null,
      }))
  }

  /** The price of one service. Without an account it is Furgonetka's public price for the carrier. */
  async price(payload: PackagePayload, service: { id: number | null; code: string }): Promise<Price> {
    const data = await this.request("/packages/calculate-price", {
      method: "POST",
      version: 2,
      auth: service.id ? "required" : "none",
      body: {
        package: payload,
        services: service.id ? { service_id: [service.id] } : { service: [service.code] },
      },
    })
    const entries: any[] = data?.services_prices ?? []
    const entry = entries.find((candidate) => !service.id || candidate.service_id === service.id)
    if (!entry?.available) {
      throw new FurgonetkaError(
        "unavailable",
        "The carrier can't take this parcel",
        readIssues({ errors: entry?.errors })
      )
    }
    const price = readPrice(entry.pricing)
    if (!price) {
      throw new FurgonetkaError("unknown_outcome", "Furgonetka gave no price")
    }
    return price
  }

  /* Shipments */

  /** Furgonetka's own check of addresses and sizes. An empty list means it is fine. */
  async validate(payload: PackagePayload, tries = 3): Promise<Issue[]> {
    try {
      await this.request("/packages/validate", { method: "POST", version: 2, body: payload })
      return []
    } catch (error) {
      if (error instanceof FurgonetkaError && error.code === "rejected") {
        const wrong = error.issues.filter((issue) => issue.code !== STILL_CHECKING)
        if (error.issues.length && !wrong.length && tries > 1) {
          await sleep(1500)
          return this.validate(payload, tries - 1)
        }
        return wrong.length ? wrong : error.issues.length ? error.issues : [{ path: "", message: error.message }]
      }
      throw error
    }
  }

  /** A new package waits in "Do wysłania" and costs nothing until it is ordered. */
  async savePackage(payload: PackagePayload, id?: string | null): Promise<RemotePackage> {
    const data = await this.request(id ? `/packages/${encodeURIComponent(id)}` : "/packages", {
      method: id ? "PUT" : "POST",
      version: 2,
      body: payload,
    })
    return readPackage(data)
  }

  async package(id: string): Promise<RemotePackage> {
    return readPackage(await this.request(`/packages/${encodeURIComponent(id)}`, { version: 2 }))
  }

  async deletePackage(id: string): Promise<void> {
    await this.request(`/packages/${encodeURIComponent(id)}`, { method: "DELETE" })
  }

  /** The caller picks the UUID and keeps it, so a lost answer can be looked up instead of paid for twice. */
  async order(uuid: string, packageId: string, format: "a4" | "a6"): Promise<void> {
    await this.request(`/order-commands/${uuid}`, {
      method: "PUT",
      body: {
        packages: [{ id: packageId }],
        label: { file_format: "pdf", page_format: format },
        only_order_pickup: false,
        skip_email_send: true,
      },
    })
  }

  async orderStatus(uuid: string): Promise<CommandStatus> {
    const data = await this.request(`/order-commands/${uuid}`)
    return {
      status: readStatus(data?.status),
      packageIds: (data?.successfully_ordered_packages ?? []).map(String),
      issues: readIssues(data),
    }
  }

  async cancel(uuid: string, packageId: string): Promise<void> {
    await this.request(`/cancel-command/${uuid}`, { method: "PUT", body: { packages: [{ id: packageId }] } })
  }

  async cancelStatus(uuid: string): Promise<CommandStatus> {
    const data = await this.request(`/cancel-command/${uuid}`)
    return {
      status: readStatus(data?.status),
      packageIds: (data?.cancel_command_details ?? [])
        .filter((entry: any) => entry.cancel_success)
        .map((entry: any) => String(entry.package_id)),
      issues: readIssues(data),
    }
  }

  /** `null` while the carrier is still preparing it. */
  async label(packageId: string, format: "a4" | "a6"): Promise<Buffer | null> {
    const query = new URLSearchParams({ "label[page_format]": format })
    const response = await this.authorized(`/packages/${encodeURIComponent(packageId)}/label?${query}`, {
      headers: { Accept: "application/pdf" },
    })
    if (response.status === 204) {
      return null
    }
    if (!response.ok) {
      throw await failure(response)
    }
    const file = Buffer.from(await response.arrayBuffer())
    if (file.subarray(0, 5).toString("latin1") !== "%PDF-") {
      throw new FurgonetkaError("unknown_outcome", "Furgonetka sent something else than a PDF label")
    }
    return file
  }

  /* Transport */

  private async request(path: string, { method = "GET", body, version = 1, auth = "required" }: RequestOptions = {}) {
    const type = version === 2 ? V2 : V1
    const init: RequestInit = {
      method,
      headers: { Accept: type, ...(body ? { "Content-Type": type } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }
    const response = auth === "none" ? await this.send(path, init) : await this.authorized(path, init)
    if (!response.ok) {
      throw await failure(response)
    }
    if (response.status === 204) {
      return null
    }
    try {
      return (await response.json()) as any
    } catch {
      throw new FurgonetkaError("unknown_outcome", "Furgonetka's answer could not be read")
    }
  }

  /** A refused token means nothing was done, so one more try with a fresh token is safe for writes too. */
  private async authorized(path: string, init: RequestInit): Promise<Response> {
    const attempt = async (refresh: boolean) =>
      this.send(path, { ...init, headers: { ...init.headers, Authorization: `Bearer ${await this.token(refresh)}` } })
    const response = await attempt(false)
    return response.status === 401 ? attempt(true) : response
  }

  private async send(path: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchImpl(this.host + path, {
        ...init,
        redirect: "manual",
        signal: AbortSignal.timeout(this.options.timeoutMs),
      })
    } catch {
      // The original error can hold the address with a code in it.
      throw new FurgonetkaError("unknown_outcome", "Furgonetka is not answering")
    }
  }
}

/** How Furgonetka says "no such command" and "no such package": with a 400, not a 404. */
const MISSING = ["commandNotExists", "packageOwner"]

async function failure(response: Response): Promise<FurgonetkaError> {
  const data: any = await response.json().catch(() => null)
  const issues = readIssues(data)
  const message = typeof data?.message === "string" && data.message ? data.message : null
  switch (true) {
    case response.status === 401:
      return new FurgonetkaError("unauthorized", "Furgonetka refused the connection. Connect the account again")
    case response.status === 404 || issues.some((issue) => MISSING.includes(issue.code ?? "")):
      return new FurgonetkaError("not_found", message ?? "Furgonetka doesn't know this shipment")
    case response.status === 409:
      return new FurgonetkaError(
        "terms_required",
        message ?? "Accept the carrier's terms in the Furgonetka panel first",
        issues
      )
    case response.status === 429:
      return new FurgonetkaError("rate_limited", "Too many requests to Furgonetka, try again in a moment")
    case response.status >= 500:
      return new FurgonetkaError("unknown_outcome", `Furgonetka has a problem (${response.status})`)
    default:
      return new FurgonetkaError("rejected", message ?? "Furgonetka did not accept the data", issues)
  }
}

export function readIssues(data: any): Issue[] {
  const list = Array.isArray(data?.errors) ? data.errors : []
  return list.slice(0, 20).map((entry: any) => {
    // The same field comes as "/pickup/street", "package.pickup.street" or "parcels[0][weight]".
    const path = String(entry?.path ?? "")
      .replace(/\[(\w+)\]/g, ".$1")
      .replace(/\//g, ".")
      .replace(/^\.+/, "")
      .replace(/^package\./, "")
    return {
      path,
      message: String(entry?.message || entry?.details || entry?.code || "Invalid value"),
      ...(entry?.code ? { code: String(entry.code) } : {}),
    }
  })
}

const readStatus = (status: unknown): CommandStatus["status"] =>
  status === "successful" || status === "partial_success" ? "successful" : status === "error" ? "error" : "pending"

/** `null` for a missing amount. It must never turn into a zero, which is what `Number(null)` gives. */
const readAmount = (value: unknown): number | null =>
  value != null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null

function readPrice(pricing: any): Price | null {
  const gross = readAmount(pricing?.price_gross)
  return gross === null ? null : { gross, net: readAmount(pricing.price_net), info: pricing.price_info || null }
}

function readPackage(data: any): RemotePackage {
  if (!data?.package_id) {
    throw new FurgonetkaError("unknown_outcome", "Furgonetka's answer has no shipment in it")
  }
  return {
    id: String(data.package_id),
    state: String(data.state ?? ""),
    price: readPrice(data.pricing),
    parcels: (data.parcels ?? []).map((entry: any) => ({
      number: entry.package_no ? String(entry.package_no) : null,
      state: entry.state ?? null,
      description: entry.state_description ?? null,
      // It becomes a link in the admin and in the e-mail to the customer.
      url: /^https:\/\//i.test(entry.tracking_url ?? "") ? String(entry.tracking_url) : null,
    })),
  }
}
