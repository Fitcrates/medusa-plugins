import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { subscribeToNewsletterWorkflow } from "../../../../workflows/subscription"
import { moduleOf, newsletterOf } from "../../../utils"
import type { AddSubscriber, ListSubscribers } from "../../../validators"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { limit, offset, q, status } = req.validatedQuery as ListSubscribers
  const [subscribers, count] = await moduleOf(req).listAndCountSesNewsletterSubscribers(
    { ...(q ? { q } : {}), ...(status ? { status } : {}) },
    {
      // Without the tokens: they work as a key to somebody's subscription.
      select: ["id", "email", "status", "locale", "source", "consented_at", "confirmed_at", "unsubscribed_at", "created_at"],
      order: { created_at: "DESC" },
      take: limit,
      skip: offset,
    }
  )
  res.json({ subscribers, count, limit, offset })
}

export async function POST(req: MedusaRequest<AddSubscriber>, res: MedusaResponse) {
  const { email, locale, confirmed } = req.validatedBody
  if (confirmed) {
    await newsletterOf(req).subscribers.request({ email, locale, source: "admin" }, true)
  } else {
    await subscribeToNewsletterWorkflow(req.scope).run({ input: { email, locale, source: "admin" } })
  }
  const subscriber = await newsletterOf(req).subscribers.byEmail(email)
  if (subscriber && ["bounced", "complained"].includes(subscriber.status)) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      subscriber.status === "bounced"
        ? "E-mails to this address came back. Allow the address on the list of subscribers first"
        : "This person reported your e-mail as spam. Allow the address on the list of subscribers first"
    )
  }
  res.json({ subscriber: { id: subscriber!.id, email: subscriber!.email, status: subscriber!.status } })
}
