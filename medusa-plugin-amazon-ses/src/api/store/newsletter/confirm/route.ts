import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { confirmNewsletterWorkflow } from "../../../../workflows/subscription"
import type { Token } from "../../../validators"

/** For a confirmation page of your own. Call it when the person presses a button, not when the page opens. */
export async function POST(req: MedusaRequest<Token>, res: MedusaResponse) {
  const { result } = await confirmNewsletterWorkflow(req.scope).run({ input: { token: req.validatedBody.token } })
  if (!result.ok) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "This link has expired or was used already")
  }
  res.json({ status: "subscribed" })
}
