import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { readSnsMessage, recordSesEvent, snsUrl, verifySns } from "../../../../lib/events"
import { newsletterOf } from "../../../utils"

/** Bounces, complaints, deliveries, opens and clicks, brought by Amazon SNS. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const newsletter = newsletterOf(req)
  const topicArn = newsletter.enabled ? newsletter.options.topicArn : undefined
  if (!topicArn) {
    res.sendStatus(404)
    return
  }
  const message = readSnsMessage(req.body)
  if (!message || !(await verifySns(message, topicArn))) {
    res.sendStatus(403)
    return
  }
  if (message.Type === "SubscriptionConfirmation") {
    const url = snsUrl(message.SubscribeURL)
    // Amazon asks again when this fails.
    const answer = url ? await fetch(url, { redirect: "error", signal: AbortSignal.timeout(10_000) }) : null
    req.scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .info(`Amazon SES: events of the SNS topic are ${answer?.ok ? "connected" : "not connected"}`)
    res.sendStatus(answer?.ok ? 200 : 502)
    return
  }
  if (message.Type === "Notification") {
    await recordSesEvent(newsletter, message.Message)
  }
  res.sendStatus(200)
}
