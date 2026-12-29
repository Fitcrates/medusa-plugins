import { parseOptions, type FurgonetkaOptions } from "../options"
import { insureCash, packItems } from "../parcels"
import { buildPayload, missingFields } from "../payload"
import { customerPrice, fromPln } from "../pricing"
import { decrypt, encrypt } from "../secrets"
import { readChoice, resolveServiceId, toFulfillmentOptions } from "../services"
import { statusOf } from "../shipments"

const options = (extra: object = {}): FurgonetkaOptions => {
  const parsed = parseOptions({ clientId: "a", clientSecret: "b", ...extra })
  if (!parsed.options) {
    throw new Error(parsed.problem)
  }
  return parsed.options
}

describe("options", () => {
  it("switches off without keys instead of throwing", () => {
    expect(parseOptions(undefined).problem).toMatch(/clientId/)
    expect(parseOptions({ clientId: "", clientSecret: undefined }).problem).toMatch(/clientId/)
    expect(parseOptions({ demo: true }).options?.demo).toBe(true)
  })

  it("names the wrong option", () => {
    expect(parseOptions({ clientId: "a", clientSecret: "b", labelFormat: "a5" }).problem).toMatch(/labelFormat/)
  })

  it("reads empty environment variables as not set", () => {
    const { sender, backendUrl } = options({ backendUrl: "", sender: { email: "", phone: "500600700" } })
    expect(backendUrl).toBe("http://localhost:9000")
    expect(sender).toEqual({ phone: "500600700" })
  })

  it("never spends money unless asked to", () => {
    expect(options().autoOrder).toBe(false)
  })
})

describe("parcel", () => {
  it("adds up weights and stacks sizes", () => {
    const { parcel, estimated } = packItems(
      [
        { quantity: 2, weight: 400, length: 30, width: 20, height: 5 },
        { quantity: 1, weight: 250, length: 4, width: 35, height: 10 },
      ],
      options()
    )
    expect(parcel).toEqual({ weight: 1.05, length: 35, width: 20, height: 14 })
    expect(estimated).toBe(false)
  })

  it("falls back to the default and says so", () => {
    const { parcel, estimated } = packItems([{ quantity: 1, weight: 400 }], options())
    expect(parcel).toEqual({ weight: 0.4, length: 30, width: 20, height: 15 })
    expect(estimated).toBe(true)
    expect(packItems([], options())).toMatchObject({ estimated: true, parcel: { weight: 1 } })
  })

  it("is insured for at least the cash to collect", () => {
    const parcel = { weight: 1, length: 1, width: 1, height: 1 }
    const values = (parcels: object[], cash: number | null) => insureCash(parcels as never, cash).map((entry) => entry.value)
    expect(values([parcel, { ...parcel, value: 50 }], 129.5)).toEqual([79.5, 50])
    expect(values([{ ...parcel, value: 200 }], 129.5)).toEqual([200])
    expect(values([parcel], null)).toEqual([undefined])
  })

  it("reads kilograms and millimetres", () => {
    const { parcel } = packItems(
      [{ quantity: 3, weight: 1.5, length: 300, width: 205, height: 50 }],
      options({ weightUnit: "kg", dimensionUnit: "mm" })
    )
    expect(parcel).toEqual({ weight: 4.5, length: 30, width: 21, height: 15 })
  })
})

describe("services", () => {
  const account = [
    { id: 11, service: "dpd", name: "DPD", owner: "client" as const },
    { id: 12, service: "dpd", name: "DPD", owner: "furgonetka" as const },
    { id: 13, service: "orlen", name: "ORLEN", owner: "furgonetka" as const },
  ]

  it("offers every carrier before the account is connected", () => {
    const ids = toFulfillmentOptions(null).map((entry) => entry.id)
    expect(ids).toEqual(expect.arrayContaining(["inpost-point", "inpost-address", "orlen-point"]))
    expect(ids).not.toContain("orlen-address")
  })

  it("then only the account's own, with own contracts next to them", () => {
    expect(toFulfillmentOptions(account).map((entry) => entry.id)).toEqual([
      "dpd-address",
      "dpd-point",
      "orlen-point",
      "dpd-address-11",
      "dpd-point-11",
    ])
  })

  it("finds the account's ID, preferring Furgonetka's contract", () => {
    expect(resolveServiceId({ service: "dpd", delivery: "address" }, account)).toBe(12)
    expect(resolveServiceId({ service: "dpd", delivery: "address", service_id: 11 }, account)).toBe(11)
    // An ID of another account, say of the sandbox.
    expect(resolveServiceId({ service: "dpd", delivery: "address", service_id: 999 }, account)).toBe(12)
    expect(resolveServiceId({ service: "gls", delivery: "address" }, account)).toBeNull()
  })

  it("rejects options that are not ours", () => {
    expect(readChoice({ id: "manual" })).toBeNull()
    expect(readChoice({ service: "dpd", delivery: "drone" })).toBeNull()
    expect(readChoice(null)).toBeNull()
  })
})

describe("payload", () => {
  const to = { first_name: "Ola", last_name: "Nowak", address_1: "Prosta 1", address_2: "m. 2", postal_code: "00-001", city: "Warszawa", country_code: "pl", phone: "500600700" }
  const input = {
    options: options({ sender: { email: "shop@example.com", phone: "221112233" } }),
    from: { name: "Magazyn", address_1: "Długa 5", postal_code: "30-001", city: "Kraków", country_code: "pl" },
    to,
    email: "ola@example.com",
    delivery: "point" as const,
    pointId: "WAW01M",
    parcels: [{ weight: 1.2, length: 30.2, width: 20, height: 15 }],
  }

  it("has everything a point needs", () => {
    const payload = buildPayload(input)
    expect(missingFields(payload, "point")).toEqual([])
    expect(payload.receiver).toMatchObject({ name: "Ola Nowak", street: "Prosta 1 m. 2", point: "WAW01M", country_code: "PL" })
    expect(payload.pickup.company).toBe("Magazyn")
    expect(payload.parcels[0]).toMatchObject({ depth: 31, width: 20, height: 15, weight: 1.2 })
  })

  it("says what is missing", () => {
    const payload = buildPayload({ ...input, options: options(), pointId: null, to: { ...to, phone: null } })
    expect(missingFields(payload, "point").map((issue) => issue.path)).toEqual([
      "pickup.email",
      "pickup.phone",
      "receiver.phone",
      "receiver.point",
    ])
    expect(missingFields(buildPayload({ ...input, delivery: "address", to: null }), "address").map((issue) => issue.path)).toEqual(
      expect.arrayContaining(["receiver.street", "receiver.name"])
    )
  })

  it("collects cash only with a bank account in the options", () => {
    expect(buildPayload({ ...input, codAmount: 100 }).additional_services).toBeUndefined()
    const cod = { iban: "PL61109010140000071219812874", name: "Shop" }
    expect(buildPayload({ ...input, options: options({ cod }), codAmount: 100 }).additional_services).toEqual({
      cod: { amount: 100, currency: "PLN", ...cod },
    })
  })
})

describe("price", () => {
  const price = { gross: 24.6, net: 20, info: null }

  it("adds the margin and converts", () => {
    const { pricing } = options({ pricing: { markupPercent: 10, markupAmount: 1, exchangeRates: { EUR: 4 } } })
    expect(customerPrice(price, "pln", pricing)).toBe(28.06)
    expect(customerPrice(price, "eur", pricing)).toBe(7.02)
    expect(customerPrice(price, "pln", options({ pricing: { basis: "net" } }).pricing)).toBe(20)
  })

  it("doesn't sell for nothing when the net price is missing", () => {
    expect(() => customerPrice({ ...price, net: null }, "pln", options({ pricing: { basis: "net" } }).pricing)).toThrow(/no net price/)
  })

  it("refuses a currency without a rate rather than charging PLN amounts in it", () => {
    expect(() => fromPln(20, "nok", options().pricing)).toThrow(/exchange rate for NOK/)
  })
})

describe("status", () => {
  const remote = (state: string, ...parcels: string[]) => ({
    id: "1",
    state,
    price: null,
    parcels: parcels.map((entry) => ({ number: "1", state: entry, description: null, url: null })),
  })

  it("follows all parcels", () => {
    expect(statusOf(remote("ordered", "sent"), "ordered")).toBe("ordered")
    expect(statusOf(remote("ordered", "sent", "collected"), "ordered")).toBe("in_transit")
    expect(statusOf(remote("ordered", "delivered", "transit"), "in_transit")).toBe("in_transit")
    expect(statusOf(remote("ordered", "delivered", "delivered"), "in_transit")).toBe("delivered")
    expect(statusOf(remote("ordered", "returned"), "in_transit")).toBe("returned")
    expect(statusOf(remote("cancelled"), "ordered")).toBe("canceled")
    expect(statusOf(remote("ordered"), "ordered")).toBe("ordered")
  })
})

describe("secrets", () => {
  it("opens only with the same secret", () => {
    const sealed = encrypt("token", "one")
    expect(sealed).not.toContain("token")
    expect(decrypt(sealed, "one")).toBe("token")
    expect(decrypt(sealed, "two")).toBeNull()
    expect(decrypt("rubbish", "one")).toBeNull()
  })
})
