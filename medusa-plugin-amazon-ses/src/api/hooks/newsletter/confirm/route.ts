import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { renderPage } from "../../../../lib/emails"
import { confirmNewsletterWorkflow } from "../../../../workflows/subscription"
import { newsletterOf, readToken, sendPage } from "../../../utils"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { options, subscribers } = newsletterOf(req)
  const token = readToken(req)
  const subscriber = await subscribers.byConfirmToken(token)
  const kind = !subscriber ? "invalid" : subscriber.status === "subscribed" ? "confirmed" : "confirm"
  sendPage(res, renderPage(options, subscriber?.locale ?? null, { kind, token }), subscriber ? 200 : 404)
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { options, subscribers } = newsletterOf(req)
  const token = readToken(req)
  const subscriber = await subscribers.byConfirmToken(token)
  const { result } = await confirmNewsletterWorkflow(req.scope).run({ input: { token } })
  const page = renderPage(options, subscriber?.locale ?? null, { kind: result.ok ? "confirmed" : "invalid" })
  sendPage(res, page, result.ok ? 200 : 404)
}
