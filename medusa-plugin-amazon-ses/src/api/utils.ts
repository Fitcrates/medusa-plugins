import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { SesError } from "../lib/mailer"
import { SES_NEWSLETTER_MODULE } from "../modules/ses-newsletter"
import type SesNewsletterModuleService from "../modules/ses-newsletter/service"

export const moduleOf = (req: MedusaRequest) => req.scope.resolve<SesNewsletterModuleService>(SES_NEWSLETTER_MODULE)
export const newsletterOf = (req: MedusaRequest) => moduleOf(req).newsletter

/** Medusa hides the message of any other error, and here it says what to fix. */
export const toMedusaError = (error: unknown): Error =>
  error instanceof SesError ? new MedusaError(MedusaError.Types.NOT_ALLOWED, error.message) : (error as Error)

export function sendPage(res: MedusaResponse, html: string, status = 200) {
  res
    .status(status)
    .set({
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      "Cache-Control": "no-store",
      // The address holds a personal token.
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    })
    .send(html)
}

export function readToken(req: MedusaRequest): string {
  const body = req.body as { token?: unknown } | undefined
  const token = body?.token ?? req.query.token
  return typeof token === "string" && token.length < 200 ? token : ""
}
