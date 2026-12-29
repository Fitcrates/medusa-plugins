import type { FulfillmentOption } from "@medusajs/framework/types"

export type Delivery = "address" | "point"

export type AccountService = {
  id: number
  service: string
  name: string
  /** `furgonetka`: their contract with the carrier. `client`: your own one. */
  owner: "furgonetka" | "client"
}

/** What a shipping option stores: the carrier and the way of delivery, never an ID that belongs to one account. */
export type ServiceChoice = { service: string; delivery: Delivery; service_id?: number }

type Carrier = { name: string; address?: boolean; point?: string }

/** Carriers sold to every account, with the name of their points. */
export const CARRIERS: Record<string, Carrier> = {
  inpost: { name: "InPost", address: true, point: "InPost Paczkomat" },
  dpd: { name: "DPD", address: true, point: "DPD Pickup" },
  dhl: { name: "DHL", address: true, point: "DHL POP" },
  orlen: { name: "ORLEN Paczka", point: "ORLEN Paczka" },
  poczta: { name: "Pocztex", address: true, point: "Pocztex punkt" },
  ups: { name: "UPS", address: true, point: "UPS Access Point" },
  gls: { name: "GLS", address: true, point: "GLS ParcelShop" },
  fedex: { name: "FedEx", address: true, point: "FedEx punkt" },
  meest: { name: "Meest", address: true, point: "Meest punkt" },
}

export const carrierName = (service: string) => CARRIERS[service]?.name ?? service

export function toFulfillmentOptions(account: AccountService[] | null): FulfillmentOption[] {
  const own = (account ?? []).filter((entry) => entry.owner === "client")
  const available = account?.length ? new Set(account.map((entry) => entry.service)) : null

  const variants = (service: string, suffix = "", serviceId?: number) => {
    const carrier = CARRIERS[service] ?? { name: service, address: true }
    const build = (delivery: Delivery, name: string): FulfillmentOption => ({
      id: [service, delivery, serviceId].filter(Boolean).join("-"),
      name: name + suffix,
      service,
      delivery,
      ...(serviceId ? { service_id: serviceId } : {}),
    })
    return [
      ...(carrier.address ? [build("address", `${carrier.name} kurier`)] : []),
      ...(carrier.point ? [build("point", carrier.point)] : []),
    ]
  }

  return [
    ...Object.keys(CARRIERS)
      .filter((service) => !available || available.has(service))
      .flatMap((service) => variants(service)),
    // A contract of your own is a separate choice, next to Furgonetka's price for the same carrier.
    ...own.flatMap((entry) => variants(entry.service, ` (${entry.name})`, entry.id)),
  ]
}

export function readChoice(data: Record<string, unknown> | null | undefined): ServiceChoice | null {
  if (typeof data?.service !== "string" || (data.delivery !== "address" && data.delivery !== "point")) {
    return null
  }
  return {
    service: data.service,
    delivery: data.delivery,
    ...(typeof data.service_id === "number" ? { service_id: data.service_id } : {}),
  }
}

/** The account's ID of a service. It differs between accounts and between sandbox and production. */
export function resolveServiceId(choice: ServiceChoice, account: AccountService[]): number | null {
  const matching = account.filter((entry) => entry.service === choice.service)
  return (
    matching.find((entry) => entry.id === choice.service_id) ??
    matching.find((entry) => entry.owner === "furgonetka") ??
    matching[0]
  )?.id ?? null
}
