import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import { subscribeToNewsletterWorkflow, unsubscribeFromNewsletterWorkflow } from "../../../../../workflows/subscription"
import { newsletterOf } from "../../../../utils"
import type { SubscribeMe } from "../../../../validators"

const customerOf = (req: AuthenticatedMedusaRequest) =>
  req.scope.resolve(Modules.CUSTOMER).retrieveCustomer(req.auth_context.actor_id, { select: ["id", "email"] })

/**
 * Medusa does not check that an account owns its address, so the state is told only
 * for a subscription made or confirmed from this very account.
 */
async function own(req: AuthenticatedMedusaRequest) {
  const { id, email } = await customerOf(req)
  const subscriber = await newsletterOf(req).subscribers.byEmail(email)
  return { id, email, subscriber: subscriber?.customer_id === id ? subscriber : null }
}

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const { subscriber } = await own(req)
  res.json({ status: subscriber?.status ?? "none" })
}

export async function POST(req: AuthenticatedMedusaRequest<SubscribeMe>, res: MedusaResponse) {
  const { id, email } = await customerOf(req)
  await subscribeToNewsletterWorkflow(req.scope).run({ input: { ...req.validatedBody, email, customer_id: id } })
  res.status(202).json({ accepted: true })
}

export async function DELETE(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const { subscriber } = await own(req)
  if (subscriber) {
    await unsubscribeFromNewsletterWorkflow(req.scope).run({ input: { id: subscriber.id } })
  }
  res.json({ status: subscriber ? "unsubscribed" : "none" })
}
