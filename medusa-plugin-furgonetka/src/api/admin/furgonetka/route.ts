import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { describe } from "../../../lib/errors"
import { carrierName } from "../../../lib/services"
import { furgonetka } from "../../utils"

/** The state of the plugin for its settings page. Secrets never leave the server. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { core } = furgonetka(req)
  if (!core.enabled) {
    res.json({ enabled: false, problem: core.problem })
    return
  }
  const { options } = core
  const status = await core.status()
  let services: { id: number; name: string; carrier: string; own_contract: boolean }[] = []
  let problem: string | null = null
  if (status.connected) {
    try {
      services = (await core.services()).map((entry) => ({
        id: entry.id,
        name: entry.name,
        carrier: carrierName(entry.service),
        own_contract: entry.owner === "client",
      }))
    } catch (error) {
      problem = describe(error)
    }
  }
  res.json({
    enabled: true,
    problem,
    demo: options.demo,
    environment: options.environment,
    redirect_uri: core.redirectUri,
    ...status,
    services,
    sender: options.sender,
    missing_sender: (["email", "phone"] as const).filter((field) => !options.sender[field]),
    prepare: options.prepare,
    auto_order: options.autoOrder,
    auto_order_limit: options.autoOrderLimit,
    mark_shipped: options.markShipped,
    map: Boolean(options.mapApiKey),
  })
}
