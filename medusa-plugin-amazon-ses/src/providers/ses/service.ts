import type { Logger, NotificationTypes } from "@medusajs/framework/types"
import { AbstractNotificationProviderService, MedusaError } from "@medusajs/framework/utils"
import { Mailer } from "../../lib/mailer"
import { parseOptions, type EmailContent, type SesOptions } from "../../lib/options"

type ProviderData = { reply_to?: string; headers?: Record<string, string>; configuration_set?: string }

/** Sends the e-mails of Medusa and of your own code through Amazon SES. */
export class SesNotificationService extends AbstractNotificationProviderService {
  static identifier = "ses"

  private readonly options: SesOptions | null
  private readonly problem: string | undefined
  private readonly mailer: Mailer | null
  private readonly logger: Logger

  constructor({ logger }: { logger: Logger }, options: Record<string, unknown>) {
    super()
    const parsed = parseOptions(options)
    this.logger = logger
    this.problem = parsed.problem
    this.options = parsed.options ?? null
    this.mailer = parsed.options ? new Mailer(parsed.options) : null
    if (parsed.problem) {
      logger.warn(`Amazon SES: e-mails are not sent, ${parsed.problem}`)
    }
  }

  async send(
    notification: NotificationTypes.ProviderSendNotificationDTO
  ): Promise<NotificationTypes.ProviderSendNotificationResultsDTO> {
    if (!this.options || !this.mailer) {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, `Amazon SES is off: ${this.problem}`)
    }
    const content = await this.contentOf(notification)
    if (!content) {
      // A template nobody wrote is not an error: Medusa asks for more e-mails than most shops send.
      this.logger.warn(`Amazon SES: there is no template "${notification.template}", so nothing was sent`)
      return {}
    }
    if (!content.subject || !(content.html || content.text)) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, `Template "${notification.template}" gave no subject or no content`)
    }
    const extra = (notification.provider_data ?? {}) as ProviderData
    const id = await this.mailer.send({
      ...content,
      to: notification.to,
      from: notification.from || this.options.from,
      replyTo: extra.reply_to ?? this.options.replyTo,
      headers: extra.headers,
      configurationSet: extra.configuration_set ?? this.options.configurationSet,
      attachments: notification.attachments?.map((entry) => ({
        filename: entry.filename,
        content: Buffer.from(entry.content, "base64"),
        contentType: entry.content_type,
        id: entry.id,
        inline: entry.disposition === "inline",
      })),
    })
    return { id }
  }

  private async contentOf({ content, template, data, to }: NotificationTypes.ProviderSendNotificationDTO): Promise<EmailContent | null> {
    if (content?.subject && (content.html || content.text)) {
      return { subject: content.subject, html: content.html, text: content.text }
    }
    return (await this.options!.templates[template]?.(data ?? {}, { to })) ?? null
  }
}
