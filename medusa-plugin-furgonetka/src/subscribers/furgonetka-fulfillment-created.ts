import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { describe } from "../lib/errors"
import { FURGONETKA_MODULE } from "../modules/furgonetka"
import type FurgonetkaModuleService from "../modules/furgonetka/service"
import { orderFurgonetkaShipmentWorkflow } from "../workflows/order-shipment"
import { prepareFurgonetkaShipmentWorkflow } from "../workflows/prepare-shipment"

export default async function furgonetkaFulfillmentCreated({
  event: { data },
  container,
}: SubscriberArgs<{ order_id: string; fulfillment_id: string }>) {
  const { core } = container.resolve<FurgonetkaModuleService>(FURGONETKA_MODULE)
  if (!core.enabled || !core.options.prepare) {
    return
  }
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const { data: found } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "fulfillment",
    filters: { id: data.fulfillment_id },
    fields: ["data"],
  })
  // Fulfillments of other providers are none of our business.
  if (!found[0]?.data?.furgonetka_fulfillment_id) {
    return
  }

  try {
    const { result: shipment } = await prepareFurgonetkaShipmentWorkflow(container).run({ input: data })
    const { autoOrder, autoOrderLimit } = core.options
    // A guessed weight means a surcharge later, so a person looks at it first.
    if (autoOrder && shipment.status === "draft" && !shipment.estimated && shipment.price_gross! <= autoOrderLimit) {
      await orderFurgonetkaShipmentWorkflow(container).run({
        input: { id: shipment.id, price_gross: shipment.price_gross! },
      })
    }
  } catch (error) {
    // The order page shows it and offers to try again.
    logger.error(`Furgonetka: could not prepare the shipment of order ${data.order_id}: ${describe(error)}`)
  }
}

export const config: SubscriberConfig = {
  event: "order.fulfillment_created",
  context: { subscriberId: "furgonetka-fulfillment-created" },
}
