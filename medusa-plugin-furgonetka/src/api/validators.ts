import { z } from "@medusajs/framework/zod"

const parcel = z.object({
  weight: z.number().positive().max(1000),
  length: z.number().positive().max(500),
  width: z.number().positive().max(500),
  height: z.number().positive().max(500),
  value: z.number().nonnegative().max(1_000_000).optional(),
})

export const PrepareShipment = z.strictObject({
  order_id: z.string().min(1),
  fulfillment_id: z.string().min(1),
  changes: z
    .strictObject({
      service: z.string().min(1).max(40).optional(),
      service_id: z.number().int().positive().nullish(),
      delivery: z.enum(["address", "point"]).optional(),
      point_id: z.string().trim().max(60).nullish(),
      parcels: z.array(parcel).min(1).max(20).optional(),
      contents: z.string().trim().max(30).nullish(),
      cod_amount: z.number().positive().max(100_000).nullish(),
    })
    .optional(),
})
export type PrepareShipment = z.infer<typeof PrepareShipment>

export const OrderShipment = z.strictObject({ price_gross: z.number().nonnegative() })
export type OrderShipment = z.infer<typeof OrderShipment>

export const FindPoints = z
  .object({
    /** One carrier or several, separated by commas. */
    service: z.string().regex(/^[a-zA-Z]+(,[a-zA-Z]+)*$/).max(100),
    /** A town, address, postcode or the code of a point. */
    q: z.string().trim().min(2).max(100).optional(),
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
    cod: z.stringbool().optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .refine((query) => query.q || (query.lat !== undefined && query.lng !== undefined), "Send q, or lat and lng")
export type FindPoints = z.infer<typeof FindPoints>
