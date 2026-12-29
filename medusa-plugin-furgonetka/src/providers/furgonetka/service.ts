import type { Knex } from "@medusajs/framework/mikro-orm/knex"
import type {
  CalculatedShippingOptionPrice,
  CreateFulfillmentResult,
  CreateShippingOptionDTO,
  FulfillmentOption,
  IFulfillmentProvider,
  Logger,
} from "@medusajs/framework/types"
import { AbstractFulfillmentProviderService, MedusaError } from "@medusajs/framework/utils"
import { cancelByFulfillment } from "../../lib/shipments"
import { FurgonetkaCore, inCheckout } from "../../lib/core"
import { describe, FurgonetkaError, toMedusaError } from "../../lib/errors"
import { packItems } from "../../lib/parcels"
import { buildPayload, type Address } from "../../lib/payload"
import { customerPrice, fromPln } from "../../lib/pricing"
import { readChoice, toFulfillmentOptions, type ServiceChoice } from "../../lib/services"

type Dependencies = { logger: Logger; __pg_connection__: Knex }
type CalculateArgs = Parameters<IFulfillmentProvider["calculatePrice"]>
type ValidateArgs = Parameters<IFulfillmentProvider["validateFulfillmentData"]>
type CreateArgs = Parameters<IFulfillmentProvider["createFulfillment"]>

export class FurgonetkaFulfillmentService extends AbstractFulfillmentProviderService {
  static identifier = "furgonetka"

  private readonly core: FurgonetkaCore
  private readonly logger: Logger

  constructor(container: Dependencies, options: Record<string, unknown>) {
    super()
    this.logger = container.logger
    this.core = new FurgonetkaCore(options, () => container.__pg_connection__)
  }

  async getFulfillmentOptions(): Promise<FulfillmentOption[]> {
    if (!this.core.enabled) {
      return []
    }
    return toFulfillmentOptions(await this.core.servicesIfConnected().catch(() => null))
  }

  async validateOption(data: Record<string, unknown>): Promise<boolean> {
    return readChoice(data) !== null
  }

  async canCalculate(data: CreateShippingOptionDTO): Promise<boolean> {
    return readChoice(data.data) !== null
  }

  /** Runs when a customer picks the method. The point is checked here, so a wrong one never reaches an order. */
  async validateFulfillmentData(...[optionData, data]: ValidateArgs) {
    const choice = this.choice(optionData)
    if (choice.delivery === "address") {
      return { ...data, furgonetka: choice }
    }

    const code = typeof data?.point_id === "string" ? data.point_id.trim() : ""
    if (!code) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Choose a pickup point: send its code as data.point_id")
    }
    let point
    try {
      point = await inCheckout(this.core.point(choice.service, code))
    } catch (error) {
      // A shop must be able to sell while Furgonetka is down; the point is checked again before ordering.
      this.logger.warn(`Furgonetka: pickup point ${code} was not checked: ${describe(error)}`)
      return { ...data, point_id: code, furgonetka: choice }
    }
    if (!point) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, `Pickup point ${code} doesn't exist or is closed`)
    }
    return {
      ...data,
      point_id: point.code,
      // For the storefront: what to show next to the chosen method.
      point_name: point.name,
      point_address: [point.street, [point.postcode, point.city].filter(Boolean).join(" ")].filter(Boolean).join(", "),
      furgonetka: choice,
    }
  }

  async calculatePrice(...[optionData, data, context]: CalculateArgs): Promise<CalculatedShippingOptionPrice> {
    const choice = this.choice(optionData)
    try {
      const { options } = this.core
      const { pricing } = options
      const currency = String(context.currency_code ?? "pln")
      const result = (amount: number) => ({
        calculated_amount: amount,
        is_calculated_price_tax_inclusive: pricing.basis === "gross",
      })
      const items = (context.items ?? []) as unknown as {
        quantity: number
        variant?: Record<"weight" | "length" | "width" | "height", number | null>
      }[]
      const { parcel } = packItems(
        items.map(({ quantity, variant }) => ({ ...variant, quantity: Number(quantity) })),
        options
      )
      const payload = buildPayload({
        options,
        from: (context.from_location?.address ?? null) as Address | null,
        to: (context.shipping_address ?? null) as Address | null,
        email: context.email as string | undefined,
        delivery: choice.delivery,
        pointId: typeof data?.point_id === "string" ? data.point_id : null,
        parcels: [parcel],
      })
      try {
        return result(customerPrice(await inCheckout(this.core.price(payload, choice)), currency, pricing))
      } catch (error) {
        // The fallback is for a break at Furgonetka, not for a parcel that no carrier will take.
        const refused = error instanceof FurgonetkaError && error.code === "unavailable"
        if (refused || pricing.fallbackAmount === undefined) {
          throw error
        }
        this.logger.warn(`Furgonetka: charging the fallback price for ${choice.service}: ${describe(error)}`)
        return result(fromPln(pricing.fallbackAmount, currency, pricing))
      }
    } catch (error) {
      throw toMedusaError(error)
    }
  }

  /**
   * Only marks the fulfillment. The shipment itself is prepared by a subscriber: it needs the full order
   * and address of the stock location, and a problem with it must not block the fulfillment.
   */
  async createFulfillment(...[data, , , fulfillment]: CreateArgs): Promise<CreateFulfillmentResult> {
    return { data: { ...data, furgonetka_fulfillment_id: fulfillment.id }, labels: [] }
  }

  async cancelFulfillment(data: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (this.core.enabled && typeof data.furgonetka_fulfillment_id === "string") {
      try {
        await cancelByFulfillment(this.core, data.furgonetka_fulfillment_id)
      } catch (error) {
        throw toMedusaError(error)
      }
    }
    return data
  }

  /** Returns get no label by themselves: a customer sends them back as the shop's terms say. */
  async createReturnFulfillment(): Promise<CreateFulfillmentResult> {
    return { data: {}, labels: [] }
  }

  private choice(data: Record<string, unknown>): ServiceChoice {
    const choice = readChoice(data)
    if (!choice) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "This shipping option has no Furgonetka service")
    }
    return choice
  }
}
