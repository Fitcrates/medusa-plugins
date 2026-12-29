import type { Issue } from "./errors"
import type { FurgonetkaOptions, Parcel } from "./options"
import type { Delivery } from "./services"

export type Address = {
  first_name?: string | null
  last_name?: string | null
  company?: string | null
  address_1?: string | null
  address_2?: string | null
  city?: string | null
  postal_code?: string | null
  country_code?: string | null
  phone?: string | null
}

export type Contact = {
  name?: string
  company?: string
  street: string
  postcode: string
  city: string
  country_code: string
  email: string
  phone: string
  point?: string
}

export type PackagePayload = {
  pickup: Contact
  receiver: Contact
  service_id?: number
  parcels: {
    type: "package"
    weight: number
    depth: number
    width: number
    height: number
    description: string
    value?: number
  }[]
  user_reference_number?: string
  additional_services?: { cod: { amount: number; currency: "PLN"; iban: string; name: string } }
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "")

function contact(address: Address | null | undefined, email: string, phone: string): Contact {
  const name = [text(address?.first_name), text(address?.last_name)].filter(Boolean).join(" ")
  return {
    ...(name ? { name } : {}),
    ...(text(address?.company) ? { company: text(address?.company) } : {}),
    street: [text(address?.address_1), text(address?.address_2)].filter(Boolean).join(" "),
    postcode: text(address?.postal_code),
    city: text(address?.city),
    country_code: text(address?.country_code).toUpperCase() || "PL",
    email,
    phone,
  }
}

export type PayloadInput = {
  options: FurgonetkaOptions
  from: (Address & { name?: string | null }) | null
  to: Address | null
  email: string | null | undefined
  serviceId?: number
  delivery: Delivery
  pointId?: string | null
  parcels: Parcel[]
  contents?: string | null
  reference?: string
  codAmount?: number | null
}

export function buildPayload(input: PayloadInput): PackagePayload {
  const { options, from, to } = input
  const { sender } = options

  const pickup = contact(from, text(sender.email), text(sender.phone) || text(from?.phone))
  const company = text(sender.company) || pickup.company || text(from?.name)
  const receiver = contact(to, text(input.email), text(to?.phone))

  return {
    pickup: { ...pickup, ...(sender.name ? { name: sender.name } : {}), ...(company ? { company } : {}) },
    receiver: { ...receiver, ...(input.delivery === "point" && input.pointId ? { point: input.pointId } : {}) },
    ...(input.serviceId ? { service_id: input.serviceId } : {}),
    parcels: input.parcels.map((parcel) => ({
      type: "package" as const,
      weight: parcel.weight,
      depth: Math.ceil(parcel.length),
      width: Math.ceil(parcel.width),
      height: Math.ceil(parcel.height),
      description: input.contents || options.contents,
      ...(parcel.value ? { value: Math.round(parcel.value * 100) / 100 } : {}),
    })),
    ...(input.reference ? { user_reference_number: input.reference } : {}),
    ...(input.codAmount && options.cod
      ? { additional_services: { cod: { amount: input.codAmount, currency: "PLN" as const, ...options.cod } } }
      : {}),
  }
}

/** What a person has to fill in, said before Furgonetka is asked. */
export function missingFields(payload: PackagePayload, delivery: Delivery): Issue[] {
  const issues: Issue[] = []
  for (const side of ["pickup", "receiver"] as const) {
    const entry = payload[side]
    const toPoint = side === "receiver" && delivery === "point"
    const required = ["email", "phone", ...(toPoint ? [] : ["street", "postcode", "city"])] as (keyof Contact)[]
    for (const field of required) {
      if (!entry[field]) {
        issues.push({ path: `${side}.${field}`, message: `${side} ${field} is missing`, code: "required" })
      }
    }
    if (!entry.name && !entry.company) {
      issues.push({ path: `${side}.name`, message: `${side} name is missing`, code: "required" })
    }
  }
  if (delivery === "point" && !payload.receiver.point) {
    issues.push({ path: "receiver.point", message: "pickup point is missing", code: "required" })
  }
  return issues
}
