export const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const URL_PATTERN = "((?:https?://|mailto:)[^\\s)]+)"
const IMAGE = new RegExp(`^!\\[([^\\]]*)\\]\\(${URL_PATTERN}\\)$`)
const LINKED_IMAGE = new RegExp(`^\\[!\\[([^\\]]*)\\]\\(${URL_PATTERN}\\)\\]\\(${URL_PATTERN}\\)$`)
const LINK = new RegExp(`\\[([^\\]]+)\\]\\(${URL_PATTERN}\\)`, "g")
const LONE_LINK = new RegExp(`^\\[([^\\]]+)\\]\\(${URL_PATTERN}\\)$`)

const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
const TEXT = `margin:0 0 18px;font-size:16px;line-height:1.6;color:#27272a;${FONT}`
const HEADINGS = ["", "26px", "21px", "17px"]

/** Works on escaped text, so nothing a person types can become HTML of its own. */
function inline(text: string, color: string): string {
  return text
    .replace(LINK, (_, label, url) => `<a href="${url}" style="color:${color}">${label}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, "$1<em>$2</em>")
    .replace(/\n/g, "<br>")
}

const image = (alt: string, url: string) =>
  `<img src="${url}" alt="${alt}" width="536" style="display:block;width:100%;max-width:536px;height:auto;border:0">`

export const button = (label: string, url: string, color: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px"><tr><td style="background:${color}">` +
  `<a href="${url}" style="display:inline-block;padding:13px 26px;font-size:16px;font-weight:600;color:${readableOn(color)};text-decoration:none;${FONT}">${label}</a></td></tr></table>`

/** Black or white, whichever can be read on the shop's colour. */
export function readableOn(color: string): string {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const value = parseInt(color.slice(start, start + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#000000" : "#ffffff"
}

/**
 * The part of Markdown a newsletter needs, in HTML that e-mail programs understand:
 * headings, bold, italics, lists, links, images and a line. A link alone in its paragraph becomes a button.
 */
export function markdownToEmail(source: string, color: string): string {
  return escapeHtml(source.replace(/\r\n?/g, "\n"))
    .split(/\n{2,}/)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .flatMap((block): string[] => {
      const heading = block.match(/^(#{1,3}) +([^\n]+)(?:\n([\s\S]+))?$/)
      if (heading) {
        const [, { length: level }, title, rest] = heading
        const html = `<h${level} style="margin:0 0 14px;font-size:${HEADINGS[level]};line-height:1.25;color:#18181b;${FONT}">${inline(title, color)}</h${level}>`
        return rest ? [html, `<p style="${TEXT}">${inline(rest, color)}</p>`] : [html]
      }
      if (/^(-{3,}|\*{3,})$/.test(block)) {
        return ['<hr style="margin:28px 0;border:0;border-top:1px solid #e4e4e7">']
      }
      const linked = block.match(LINKED_IMAGE)
      if (linked) {
        return [`<p style="margin:0 0 20px"><a href="${linked[3]}">${image(linked[1], linked[2])}</a></p>`]
      }
      const picture = block.match(IMAGE)
      if (picture) {
        return [`<p style="margin:0 0 20px">${image(picture[1], picture[2])}</p>`]
      }
      const lone = block.match(LONE_LINK)
      if (lone) {
        return [button(lone[1], lone[2], color)]
      }
      const lines = block.split("\n")
      for (const [tag, marker] of [
        ["ul", /^[-*] +/],
        ["ol", /^\d+\. +/],
      ] as const) {
        if (lines.every((line) => marker.test(line))) {
          const items = lines.map((line) => `<li style="margin:0 0 6px">${inline(line.replace(marker, ""), color)}</li>`)
          return [`<${tag} style="${TEXT};padding-left:22px">${items.join("")}</${tag}>`]
        }
      }
      return [`<p style="${TEXT}">${inline(block, color)}</p>`]
    })
    .join("\n")
}

/** The plain version for programs that show no HTML. */
export const markdownToText = (source: string) =>
  source
    .replace(/\r\n?/g, "\n")
    .replace(new RegExp(LINKED_IMAGE.source, "gm"), "$1: $3")
    .replace(new RegExp(IMAGE.source, "gm"), "$1")
    .replace(LINK, "$1: $2")
    .replace(/^#{1,3} +/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .trim()

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", "#39": "'" }

export const htmlToText = (html: string) =>
  html
    .replace(/<(style|script|head|title)[\s\S]*?<\/\1>/gi, "")
    .replace(/<a\b[^>]*?href=(["'])(https?:.+?|\{\{\w+\}\})\1[^>]*>([\s\S]*?)<\/a>/gi, "$3 ($2)")
    .replace(/<(br|\/p|\/div|\/h\d|\/li|\/tr)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#?\w+);/g, (whole, name) => ENTITIES[name] ?? whole)
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
