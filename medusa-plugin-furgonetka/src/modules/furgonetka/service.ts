import type { Knex } from "@medusajs/framework/mikro-orm/knex"
import type { Logger } from "@medusajs/framework/types"
import { MedusaService } from "@medusajs/framework/utils"
import { FurgonetkaCore } from "../../lib/core"
import { FurgonetkaConnection } from "./models/connection"
import { FurgonetkaShipment } from "./models/shipment"

type Dependencies = { logger: Logger; __pg_connection__: Knex }

export default class FurgonetkaModuleService extends MedusaService({ FurgonetkaConnection, FurgonetkaShipment }) {
  readonly core: FurgonetkaCore

  constructor(container: Dependencies, options?: Record<string, unknown>) {
    super(...arguments)
    this.core = new FurgonetkaCore(options, () => container.__pg_connection__)
    if (this.core.problem) {
      container.logger.warn(`Furgonetka: the plugin is off, ${this.core.problem}`)
    }
  }
}
