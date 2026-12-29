import { model } from "@medusajs/framework/utils"

export const FurgonetkaShipment = model
  .define("furgonetka_shipment", {
    id: model.id({ prefix: "fgship" }).primaryKey(),
    fulfillment_id: model.text().unique(),
    order_id: model.text().index(),
    /** Where the package below lives: `production`, `sandbox` or `demo`, and in which company's account. */
    environment: model.text(),
    company_id: model.text().nullable(),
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
    /** The command may still be on its way for a while after this. */
    order_sent_at: model.dateTime().nullable(),
    cancel_uuid: model.text().nullable(),
    /** The fulfillment is canceled, so the label has to be as well. The job tries until it is. */
    cancel_requested_at: model.dateTime().nullable(),
    price_gross: model.float().nullable(),
    price_net: model.float().nullable(),
    price_info: model.text().nullable(),

    tracking: model.json().nullable(),
    error: model.text().nullable(),
    issues: model.json().nullable(),
    ordered_at: model.dateTime().nullable(),
    synced_at: model.dateTime().nullable(),
    /** The last status that the order in Medusa knows about. */
    applied_status: model.text().nullable(),

    /** One action at a time on a shipment, on many servers too. Expires after a crash. */
    busy_token: model.text().nullable(),
    busy_until: model.dateTime().nullable(),
  })
  .indexes([{ on: ["status", "synced_at"] }])
