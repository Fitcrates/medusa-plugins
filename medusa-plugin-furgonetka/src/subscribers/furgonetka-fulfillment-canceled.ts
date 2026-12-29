import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { describe } from "../lib/errors"
import { shipments } from "../lib/shipments"
import { FURGONETKA_MODULE } from "../modules/furgonetka"
import type FurgonetkaModuleService from "../modules/furgonetka/service"
import { syncFurgonetkaShipmentsWorkflow } from "../workflows/sync-shipments"

/**
 * Medusa asks only the provider of a fulfillment to cancel it. A label bought for a fulfillment of another
 * provider would stay valid and paid for, so it is canceled here.
 */
export default async function furgonetkaFulfillmentCanceled({
  event: { data },
  container,
}: SubscriberArgs<{ order_id: string; fulfillment_id: string }>) {
  const { core } = container.resolve<FurgonetkaModuleService>(FURGONETKA_MODULE)
  if (!core.enabled) {
    return
  }
  const shipment = await shipments(core).find({ fulfillment_id: data.fulfillment_id })
  if (!shipment || shipment.status === "canceled") {
    return
  }
  await shipments(core).requestCancel(shipment.id)
  try {
    await syncFurgonetkaShipmentsWorkflow(container).run({ input: { id: shipment.id } })
  } catch (error) {
    // The job tries again, and the order page shows the label until it is gone.
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`Furgonetka: the label of the canceled fulfillment ${data.fulfillment_id} is not canceled yet: ${describe(error)}`)
  }
}

export const config: SubscriberConfig = {
  event: "order.fulfillment_canceled",
  context: { subscriberId: "furgonetka-fulfillment-canceled" },
}
