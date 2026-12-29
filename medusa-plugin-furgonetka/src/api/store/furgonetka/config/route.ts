import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { furgonetka } from "../../../utils"

/** What the storefront needs to open Furgonetka's points map. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { core } = furgonetka(req)
  res.json({
    enabled: core.enabled,
    map: core.enabled && core.options.mapApiKey
      ? { api_key: core.options.mapApiKey, env: core.options.environment, script: "https://furgonetka.pl/js/dist/map/map.js" }
      : null,
  })
}
