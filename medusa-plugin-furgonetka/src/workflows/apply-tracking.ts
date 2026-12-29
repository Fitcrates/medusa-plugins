import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { createOrderShipmentWorkflow, markOrderFulfillmentAsDeliveredWorkflow } from "@medusajs/medusa/core-flows"
import type { Shipment } from "../lib/shipments"
import { FURGONETKA_MODULE } from "../modules/furgonetka"
import type FurgonetkaModuleService from "../modules/furgonetka/service"

/** Brings what the carrier says into Medusa: marks the order as shipped, then as delivered. */
export async function applyToOrder(container: MedusaContainer, shipment: Shipment): Promise<void> {
  const { core } = container.resolve<FurgonetkaModuleService>(FURGONETKA_MODULE)
  const { options } = core
  const moving = shipment.status === "in_transit" || shipment.status === "delivered"
  const ship =
    options.markShipped !== "never" && (moving || (options.markShipped === "ordered" && shipment.status === "ordered"))
  const deliver = options.markDelivered && shipment.status === "delivered"
  if (!ship && !deliver) {
    return
  }

  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "fulfillment",
    filters: { id: shipment.fulfillment_id },
    fields: ["id", "shipped_at", "delivered_at", "canceled_at", "items.line_item_id", "items.quantity"],
  })
  const fulfillment = data[0] as unknown as
    | {
        shipped_at: string | null
        delivered_at: string | null
        canceled_at: string | null
        items: { line_item_id: string; quantity: number }[]
      }
    | undefined
  if (!fulfillment || fulfillment.canceled_at) {
    return
  }
  let shipped = Boolean(fulfillment.shipped_at)
  // The e-mail to the customer needs a number, so wait for one.
  if (ship && !shipped && shipment.tracking?.length) {
    await createOrderShipmentWorkflow(container).run({
      input: {
        order_id: shipment.order_id,
        fulfillment_id: shipment.fulfillment_id,
        items: fulfillment.items.map((item) => ({ id: item.line_item_id, quantity: Number(item.quantity) })),
        labels: shipment.tracking.map((entry) => ({
          tracking_number: entry.number,
          tracking_url: entry.url ?? "",
          label_url: new URL(`/admin/furgonetka/shipments/${shipment.id}/label`, options.backendUrl).toString(),
        })),
      },
    })
    shipped = true
  }
  if (deliver && shipped && !fulfillment.delivered_at) {
    await markOrderFulfillmentAsDeliveredWorkflow(container).run({
      input: { orderId: shipment.order_id, fulfillmentId: shipment.fulfillment_id },
    })
  }
}
