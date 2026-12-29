import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { newsletterOf, toMedusaError } from "../../../utils"
import type { SendTest } from "../../../validators"

/** Sends the campaign as it is in the editor to one address. */
export async function POST(req: MedusaRequest<SendTest>, res: MedusaResponse) {
  const { to, locale, ...content } = req.validatedBody
  try {
    await newsletterOf(req).sendTest(content, to, locale ?? null)
  } catch (error) {
    throw toMedusaError(error)
  }
  res.json({ sent: true })
}
