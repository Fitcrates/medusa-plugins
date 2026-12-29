import { Module } from "@medusajs/framework/utils"
import SesNewsletterModuleService from "./service"

export const SES_NEWSLETTER_MODULE = "ses_newsletter"

export default Module(SES_NEWSLETTER_MODULE, { service: SesNewsletterModuleService })
