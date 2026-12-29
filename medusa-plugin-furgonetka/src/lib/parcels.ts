import type { FurgonetkaOptions, Parcel } from "./options"

export type PackedItem = {
  quantity: number
  weight?: number | null
  length?: number | null
  width?: number | null
  height?: number | null
}

const number = (value: unknown) => (Number(value) > 0 ? Number(value) : null)

/**
 * One parcel for everything. The size is a stack of the products when all of them have one,
 * otherwise the default box. A person can correct it before anything is ordered.
 */
export function packItems(
  items: PackedItem[],
  options: Pick<FurgonetkaOptions, "parcel" | "weightUnit" | "dimensionUnit">
): { parcel: Parcel; estimated: boolean } {
  const perKg = options.weightUnit === "g" ? 1000 : 1
  const perCm = options.dimensionUnit === "mm" ? 10 : 1

  const weights = items.map((item) => (number(item.weight) ?? 0) * item.quantity)
  const weighed = items.length > 0 && items.every((item) => number(item.weight))
  const weight = weighed ? weights.reduce((sum, entry) => sum + entry, 0) / perKg : options.parcel.weight

  const boxes = items.map((item) => {
    const sides = [number(item.length), number(item.width), number(item.height)]
    return sides.every(Boolean) ? (sides as number[]).sort((a, b) => b - a) : null
  })
  const measured = items.length > 0 && boxes.every(Boolean)
  const cm = (value: number) => Math.max(1, Math.ceil(value / perCm))
  const size = measured
    ? {
        length: cm(Math.max(...boxes.map((box) => box![0]))),
        width: cm(Math.max(...boxes.map((box) => box![1]))),
        height: cm(boxes.reduce((sum, box, index) => sum + box![2] * items[index].quantity, 0)),
      }
    : { length: options.parcel.length, width: options.parcel.width, height: options.parcel.height }

  return {
    parcel: { weight: Math.max(0.1, Math.round(weight * 100) / 100), ...size },
    estimated: !weighed || !measured,
  }
}

/** Carriers collect cash only for a shipment insured for at least that much. */
export function insureCash(parcels: Parcel[], cash: number | null | undefined): Parcel[] {
  const [first, ...rest] = parcels
  const missing = (cash ?? 0) - parcels.reduce((sum, parcel) => sum + (parcel.value ?? 0), 0)
  return missing > 0 ? [{ ...first, value: Math.round(((first.value ?? 0) + missing) * 100) / 100 }, ...rest] : parcels
}
