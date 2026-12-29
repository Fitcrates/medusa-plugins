import type { Price } from "./client"
import { FurgonetkaError } from "./errors"
import type { FurgonetkaOptions } from "./options"

type Pricing = FurgonetkaOptions["pricing"]

/** Furgonetka counts in PLN; the shop may sell in something else. */
export function fromPln(amount: number, currency: string, pricing: Pick<Pricing, "exchangeRates">): number {
  const code = currency.toLowerCase()
  const rates = Object.fromEntries(Object.entries(pricing.exchangeRates).map(([key, rate]) => [key.toLowerCase(), rate]))
  const rate = code === "pln" ? 1 : rates[code]
  if (!rate) {
    throw new FurgonetkaError("rejected", `Add an exchange rate for ${code.toUpperCase()} to the plugin's pricing options`)
  }
  return Math.round((amount / rate) * 100) / 100
}

export function customerPrice(price: Price, currency: string, pricing: Pricing): number {
  const base = pricing.basis === "gross" ? price.gross : price.net
  if (base === null) {
    throw new FurgonetkaError("unknown_outcome", "Furgonetka gave no net price")
  }
  return fromPln(base * (1 + pricing.markupPercent / 100) + pricing.markupAmount, currency, pricing)
}
