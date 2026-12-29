import { model } from "@medusajs/framework/utils"

export const FurgonetkaShipment = model
  .define("furgonetka_shipment", {
    id: model.id({ prefix: "fgship" }).primaryKey(),
    fulfillment_id: model.text().unique(),
    order_id: model.text().index(),
    environment: model.text(),
    status: model
      .enum(["problem", "draft", "ordering", "ordered", "in_transit", "delivered", "returned", "canceled"])
      .default("problem"),

    service: model.text(),
    service_id: model.number().nullable(),
    delivery: model.enum(["address", "point"]),
    point_id: model.text().nullable(),
    parcels: model.json(),
    /** The size or weight was guessed, because a product has none. */
    estimated: model.boolean().default(false),
    contents: model.text().nullable(),
    cod_amount: model.float().nullable(),

    /** The number in Furgonetka, not the tracking number. */
    package_id: model.text().nullable(),
    /** Chosen before the shipment is ordered and kept, so a lost answer never leads to a second purchase. */
    order_uuid: model.text().nullable(),
    cancel_uuid: model.text().nullable(),
    price_gross: model.float().nullable(),
    price_net: model.float().nullable(),
    price_info: model.text().nullable(),

    tracking: model.json().nullable(),
    error: model.text().nullable(),
    issues: model.json().nullable(),
    ordered_at: model.dateTime().nullable(),
    synced_at: model.dateTime().nullable(),
  })
  .indexes([{ on: ["status", "synced_at"] }])
