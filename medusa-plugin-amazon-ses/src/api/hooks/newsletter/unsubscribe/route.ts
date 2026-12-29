import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { renderPage } from "../../../../lib/emails"
import { unsubscribeFromNewsletterWorkflow } from "../../../../workflows/subscription"
import { newsletterOf, readToken, sendPage } from "../../../utils"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { options, subscribers } = newsletterOf(req)
  const token = readToken(req)
  const subscriber = await subscribers.byUnsubscribeToken(token)
  const kind = !subscriber ? "invalid" : ["pending", "subscribed"].includes(subscriber.status) ? "unsubscribe" : "unsubscribed"
  sendPage(res, renderPage(options, subscriber?.locale ?? null, { kind, token }), subscriber ? 200 : 404)
}

/** The button on the page, and the one-click button of mail programs (RFC 8058). */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { options, subscribers } = newsletterOf(req)
  const token = readToken(req)
  const subscriber = await subscribers.byUnsubscribeToken(token)
  if (subscriber) {
    await unsubscribeFromNewsletterWorkflow(req.scope).run({ input: { id: subscriber.id } })
  }
  const page = renderPage(options, subscriber?.locale ?? null, { kind: subscriber ? "unsubscribed" : "invalid" })
  sendPage(res, page, subscriber ? 200 : 404)
}
