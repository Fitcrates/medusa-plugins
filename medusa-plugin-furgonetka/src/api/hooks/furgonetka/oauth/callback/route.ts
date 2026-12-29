import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { describe } from "../../../../../lib/errors"
import { furgonetka } from "../../../../utils"

/**
 * Furgonetka sends the person back here. The route is open, because the browser may come without the admin's
 * session; the one-time state, handed only to a signed-in admin, is what proves the request.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { core } = furgonetka(req)
  const { code, state } = req.query
  const { admin } = req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE)
  let result = "failed"
  if (typeof code === "string" && typeof state === "string" && code.length < 4000 && state.length < 200) {
    try {
      await core.completeSignIn(code, state)
      result = "connected"
    } catch (error) {
      req.scope.resolve(ContainerRegistrationKeys.LOGGER).warn(`Furgonetka: sign-in failed: ${describe(error)}`)
    }
  }
  const base = core.enabled ? (core.options.adminUrl ?? new URL(admin?.path ?? "/app", core.options.backendUrl).toString()) : "/app"
  res.set("Referrer-Policy", "no-referrer")
  res.redirect(`${base.replace(/\/$/, "")}/settings/furgonetka?sign_in=${result}`)
}
