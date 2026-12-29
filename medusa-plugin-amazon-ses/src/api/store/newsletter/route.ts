import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import { normalizeEmail } from "../../../lib/store"
import { subscribeToNewsletterWorkflow } from "../../../workflows/subscription"
import type { Subscribe } from "../../validators"

/** The answer is always the same, so nobody can check who is on the list. */
export async function POST(req: AuthenticatedMedusaRequest<Subscribe>, res: MedusaResponse) {
  const input = req.validatedBody
  const signedIn = req.auth_context?.actor_id
  const customer = signedIn
    ? await req.scope.resolve(Modules.CUSTOMER).retrieveCustomer(signedIn, { select: ["id", "email"] }).catch(() => null)
    : null
  await subscribeToNewsletterWorkflow(req.scope).run({
    input: {
      ...input,
      customer_id: customer?.email && normalizeEmail(customer.email) === normalizeEmail(input.email) ? customer.id : null,
    },
  })
  res.status(202).json({ accepted: true })
}
