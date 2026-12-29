import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { unsubscribeFromNewsletterWorkflow } from "../../../../workflows/subscription"
import type { Token } from "../../../validators"

/** For an unsubscribe page of your own. */
export async function POST(req: MedusaRequest<Token>, res: MedusaResponse) {
  const { result } = await unsubscribeFromNewsletterWorkflow(req.scope).run({
    input: { unsubscribe_token: req.validatedBody.token },
  })
  if (!result.ok) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "This link doesn't work")
  }
  res.json({ status: "unsubscribed" })
}
