import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { unsubscribeFromNewsletterWorkflow } from "../../../../../../workflows/subscription"

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { result } = await unsubscribeFromNewsletterWorkflow(req.scope).run({ input: { id: req.params.id } })
  if (!result.ok) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "There is no such subscriber")
  }
  res.json({ id: req.params.id, status: "unsubscribed" })
}
