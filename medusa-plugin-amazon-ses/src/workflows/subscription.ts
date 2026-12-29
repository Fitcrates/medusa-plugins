import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import { emitEventStep } from "@medusajs/medusa/core-flows"
import type { SubscribeInput } from "../lib/store"
import { SES_NEWSLETTER_MODULE } from "../modules/ses-newsletter"
import type SesNewsletterModuleService from "../modules/ses-newsletter/service"

/** Your own subscribers can listen to the last two, for example to send a welcome code. */
export const NewsletterEvents = {
  REQUESTED: "ses_newsletter.requested",
  SUBSCRIBED: "ses_newsletter.subscribed",
  UNSUBSCRIBED: "ses_newsletter.unsubscribed",
} as const

const subscribeStep = createStep("request-newsletter-subscription", async (input: SubscribeInput, { container }) => {
  const { newsletter } = container.resolve<SesNewsletterModuleService>(SES_NEWSLETTER_MODULE)
  const { doubleOptIn } = newsletter.options.newsletter
  const { subscriber, changed } = await newsletter.subscribers.request(input, !doubleOptIn)
  return new StepResponse({ id: subscriber.id, email: subscriber.email, changed, confirmed: !doubleOptIn })
})

/** Asks for a subscription. The e-mail with the confirmation goes out in the background. */
export const subscribeToNewsletterWorkflow = createWorkflow("subscribe-to-newsletter", (input: SubscribeInput) => {
  const result = subscribeStep(input)
  when({ result }, ({ result }) => result.changed).then(() => {
    const event = transform({ result }, ({ result }) => ({
      eventName: result.confirmed ? NewsletterEvents.SUBSCRIBED : NewsletterEvents.REQUESTED,
      data: { id: result.id, email: result.email },
    }))
    emitEventStep(event as never)
  })
  return new WorkflowResponse(result)
})

const confirmStep = createStep("confirm-newsletter-subscription", async (input: { token: string }, { container }) => {
  const { newsletter } = container.resolve<SesNewsletterModuleService>(SES_NEWSLETTER_MODULE)
  const result = await newsletter.subscribers.confirm(input.token)
  return new StepResponse({
    ok: Boolean(result),
    changed: Boolean(result?.changed),
    data: { id: result?.subscriber.id, email: result?.subscriber.email },
  })
})

export const confirmNewsletterWorkflow = createWorkflow("confirm-newsletter", (input: { token: string }) => {
  const result = confirmStep(input)
  when({ result }, ({ result }) => result.changed).then(() => {
    emitEventStep({ eventName: NewsletterEvents.SUBSCRIBED, data: result.data } as never)
  })
  return new WorkflowResponse(result)
})

export type UnsubscribeInput = { id: string } | { unsubscribe_token: string }

const unsubscribeStep = createStep("unsubscribe-from-newsletter", async (input: UnsubscribeInput, { container }) => {
  const { newsletter } = container.resolve<SesNewsletterModuleService>(SES_NEWSLETTER_MODULE)
  const result = await newsletter.subscribers.unsubscribe(input)
  return new StepResponse({
    ok: Boolean(result),
    changed: Boolean(result?.changed),
    data: { id: result?.subscriber.id, email: result?.subscriber.email },
  })
})

export const unsubscribeFromNewsletterWorkflow = createWorkflow("unsubscribe-from-newsletter", (input: UnsubscribeInput) => {
  const result = unsubscribeStep(input)
  when({ result }, ({ result }) => result.changed).then(() => {
    emitEventStep({ eventName: NewsletterEvents.UNSUBSCRIBED, data: result.data } as never)
  })
  return new WorkflowResponse(result)
})
