import { button, escapeHtml, htmlToText, markdownToEmail, markdownToText, readableOn } from "./markdown"
import { messagesFor, type Messages } from "./messages"
import type { EmailContent, SesOptions } from "./options"

/** Stands for the personal link until the e-mail is sent, so a campaign is rendered once per language. */
export const UNSUBSCRIBE = "{{unsubscribe_url}}"

const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

type Newsletter = SesOptions["newsletter"]

export const shopName = ({ newsletter, from }: Pick<SesOptions, "newsletter" | "from">) =>
  newsletter.brand.name || (newsletter.from ?? from).match(/^\s*"?([^"<]+?)"?\s*</)?.[1] || ""

const textsFor = (options: SesOptions, locale?: string | null) =>
  messagesFor(locale, options.newsletter, shopName(options))

function footer(texts: Messages, brand: Newsletter["brand"]): string {
  const small = `margin:0 0 6px;font-size:13px;line-height:1.5;color:#71717a;${FONT}`
  return (
    `<p style="${small}">${escapeHtml(texts.why)}</p>` +
    (brand.address ? `<p style="${small}">${escapeHtml(brand.address)}</p>` : "") +
    `<p style="${small}"><a href="${UNSUBSCRIBE}" style="color:#71717a">${escapeHtml(texts.unsubscribe)}</a></p>`
  )
}

function layout(input: { locale: string; subject: string; preheader?: string; body: string; footer: string; brand: Newsletter["brand"]; shop: string }) {
  const { brand } = input
  const name = brand.logoUrl
    ? `<img src="${escapeHtml(brand.logoUrl)}" alt="${escapeHtml(input.shop)}" height="36" style="display:block;height:36px;width:auto;border:0">`
    : `<span style="font-size:19px;font-weight:700;color:${brand.color};${FONT}">${escapeHtml(input.shop)}</span>`
  return `<!DOCTYPE html>
<html lang="${escapeHtml(input.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(input.subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f4f4f5">
${input.preheader ? `<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(input.preheader)}${"&#847;&zwnj;&nbsp;".repeat(60)}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff">
<tr><td style="padding:28px 32px 20px">${brand.url ? `<a href="${escapeHtml(brand.url)}" style="text-decoration:none">${name}</a>` : name}</td></tr>
<tr><td style="padding:4px 32px 16px">
${input.body}
</td></tr>
<tr><td style="padding:20px 32px 28px;border-top:1px solid #e4e4e7">${input.footer}</td></tr>
</table>
</td></tr></table>
</body>
</html>`
}

export type CampaignContent = {
  subject: string
  preheader?: string | null
  format: "text" | "html"
  content: string
}

export function renderCampaign(campaign: CampaignContent, options: SesOptions, locale?: string | null): Required<EmailContent> {
  const texts = textsFor(options, locale)
  const { brand } = options.newsletter
  const { subject } = campaign
  const plainFooter = [texts.why, brand.address, `${texts.unsubscribe}: ${UNSUBSCRIBE}`].filter(Boolean).join("\n")

  if (campaign.format === "html") {
    // Your own HTML decides where the link goes; without one, the usual footer is added.
    const own = campaign.content.replace(/\{\{\s*unsubscribe_url\s*\}\}/g, UNSUBSCRIBE)
    const extra = own.includes(UNSUBSCRIBE) ? "" : `<div style="padding:24px;text-align:center">${footer(texts, brand)}</div>`
    const end = own.search(/<\/body>/i)
    const html = end < 0 ? own + extra : own.slice(0, end) + extra + own.slice(end)
    const text = htmlToText(html)
    return { subject, html, text: text.includes(UNSUBSCRIBE) ? text : `${text}\n\n--\n${plainFooter}` }
  }
  return {
    subject,
    html: layout({
      locale: texts.locale,
      subject,
      preheader: campaign.preheader ?? undefined,
      body: markdownToEmail(campaign.content, brand.color),
      footer: footer(texts, brand),
      brand,
      shop: shopName(options),
    }),
    text: `${markdownToText(campaign.content)}\n\n--\n${plainFooter}`,
  }
}

export function personalize(email: Required<EmailContent>, unsubscribeUrl: string): Required<EmailContent> {
  return {
    subject: email.subject,
    html: email.html.replaceAll(UNSUBSCRIBE, () => escapeHtml(unsubscribeUrl)),
    text: email.text.replaceAll(UNSUBSCRIBE, () => unsubscribeUrl),
  }
}

export async function renderConfirmation(
  options: SesOptions,
  input: { url: string; locale: string | null; email: string }
): Promise<EmailContent> {
  const texts = textsFor(options, input.locale)
  const { newsletter } = options
  if (newsletter.confirmationEmail) {
    return newsletter.confirmationEmail({ ...input, locale: texts.locale })
  }
  const paragraph = (text: string) =>
    `<p style="margin:0 0 20px;font-size:16px;line-height:1.6;color:#27272a;${FONT}">${escapeHtml(text)}</p>`
  return {
    subject: texts.confirmSubject,
    html: layout({
      locale: texts.locale,
      subject: texts.confirmSubject,
      body:
        `<h1 style="margin:0 0 14px;font-size:26px;line-height:1.25;color:#18181b;${FONT}">${escapeHtml(texts.confirmTitle)}</h1>` +
        paragraph(texts.confirmText) +
        button(escapeHtml(texts.confirmButton), escapeHtml(input.url), newsletter.brand.color),
      footer: `<p style="margin:0;font-size:13px;line-height:1.5;color:#71717a;${FONT}">${escapeHtml(texts.confirmIgnore)}</p>`,
      brand: newsletter.brand,
      shop: shopName(options),
    }),
    text: `${texts.confirmText}\n\n${input.url}\n\n${texts.confirmIgnore}`,
  }
}

/** The small page behind the links in e-mails, for shops that have no page of their own. */
export function renderPage(
  options: SesOptions,
  locale: string | null,
  view: { kind: "confirm" | "confirmed" | "unsubscribe" | "unsubscribed" | "invalid"; token?: string }
): string {
  const texts = textsFor(options, locale)
  const { color } = options.newsletter.brand
  const { title, text, action } = {
    confirm: { title: texts.confirmTitle, text: texts.confirmPageText, action: texts.confirmButton },
    confirmed: { title: texts.confirmedTitle, text: texts.confirmedText, action: "" },
    unsubscribe: { title: texts.unsubscribeTitle, text: texts.unsubscribeText, action: texts.unsubscribeButton },
    unsubscribed: { title: texts.unsubscribedTitle, text: texts.unsubscribedText, action: "" },
    invalid: { title: texts.invalidTitle, text: texts.invalidText, action: "" },
  }[view.kind]
  // Mail programs open links to scan them, so only the button changes anything.
  const form =
    action && view.token
      ? `<form method="post"><input type="hidden" name="token" value="${escapeHtml(view.token)}"><button>${escapeHtml(action)}</button></form>`
      : ""
  const { url } = options.newsletter.brand
  const shop = escapeHtml(shopName(options))
  return `<!DOCTYPE html>
<html lang="${escapeHtml(texts.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f4f5;color:#18181b;${FONT}}
main{box-sizing:border-box;width:min(480px,100% - 32px);padding:36px 32px;background:#fff}
h1{margin:0 0 12px;font-size:24px;line-height:1.25}
p{margin:0 0 24px;font-size:16px;line-height:1.6}
a{color:inherit}
button{padding:13px 24px;border:0;background:${color};color:${readableOn(color)};font-size:16px;font-weight:600;font-family:inherit;cursor:pointer}
button:focus-visible{outline:3px solid #2563eb;outline-offset:3px}
</style>
</head>
<body><main>
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(text)}</p>
${form}${url && !form ? `<a href="${escapeHtml(url)}">${shop || escapeHtml(url)}</a>` : ""}
</main></body>
</html>`
}
