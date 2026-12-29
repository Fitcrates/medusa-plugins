import type { MedusaContainer } from "@medusajs/framework/types"
import { FURGONETKA_MODULE } from "../modules/furgonetka"
import type FurgonetkaModuleService from "../modules/furgonetka/service"
import { syncFurgonetkaShipmentsWorkflow } from "../workflows/sync-shipments"

export default async function furgonetkaSyncJob(container: MedusaContainer) {
  const { core } = container.resolve<FurgonetkaModuleService>(FURGONETKA_MODULE)
  if (core.enabled && (await core.status()).connected) {
    await syncFurgonetkaShipmentsWorkflow(container).run({ input: {} })
  }
}

export const config = { name: "furgonetka-sync", schedule: "*/10 * * * *" }
