import { ModuleProvider, Modules } from "@medusajs/framework/utils"
import { FurgonetkaFulfillmentService } from "./service"

export default ModuleProvider(Modules.FULFILLMENT, { services: [FurgonetkaFulfillmentService] })
