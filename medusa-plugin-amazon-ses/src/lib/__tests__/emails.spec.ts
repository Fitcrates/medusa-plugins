import { personalize, renderCampaign, renderConfirmation, renderPage, UNSUBSCRIBE } from "../emails"
import { encodeAddress, readError } from "../mailer"
import { htmlToText, markdownToEmail, markdownToText, readableOn } from "../markdown"
import { messagesFor } from "../messages"
import { parseOptions, type SesOptions } from "../options"

const options = (extra: object = {}): SesOptions => {
  const parsed = parseOptions({ demo: true, from: "Shop <shop@example.com>", ...extra })
  if (!parsed.options) {
    throw new Error(parsed.problem)
  }
  return parsed.options
}

describe("options", () => {
  it("switches off without keys instead of throwing", () => {
    expect(parseOptions(undefined).problem).toBe("missing region, from, accessKeyId, secretAccessKey")
    expect(parseOptions({ region: "eu-central-1", from: "a@b.pl", useDefaultCredentials: true }).options).toBeDefined()
    expect(parseOptions({ region: "eu-central-1", from: "not an address" }).problem).toMatch(/"from"/)
    expect(parseOptions({ demo: true, topicArn: "nonsense" }).problem).toMatch(/topicArn/)
  })

  it("refuses links that would not work", () => {
    const page = (unsubscribeUrl: string) => parseOptions({ demo: true, newsletter: { unsubscribeUrl } }).problem
    expect(page("/newsletter/out")).toMatch(/unsubscribeUrl/)
    expect(page("https://{locale}.shop.pl/out")).toBeUndefined()
    expect(parseOptions({ demo: true, backendUrl: "api.shop.pl" }).problem).toMatch(/backendUrl/)
  })

  it("refuses an address that could smuggle a header", () => {
    expect(parseOptions({ demo: true, from: "Shop\r\nBcc: x@y.z <a@b.pl>" }).problem).toMatch(/"from"/)
  })
})

describe("markdown", () => {
  const html = (source: string) => markdownToEmail(source, "#1d4a4c")

  it("knows what a newsletter needs", () => {
    expect(html("# Hi\ntext")).toMatch(/<h1[^>]*>Hi<\/h1>\n<p[^>]*>text<\/p>/)
    expect(html("**bold** and *it*")).toMatch(/<strong>bold<\/strong> and <em>it<\/em>/)
    expect(html("- a\n- b").match(/<li/g)).toHaveLength(2)
    expect(html("a [link](https://x.pl/?a=1&b=2) b")).toContain('<a href="https://x.pl/?a=1&amp;b=2"')
    expect(html("![Coat](https://x.pl/c.jpg)")).toContain('alt="Coat"')
    expect(html("one\r\n\r\ntwo").match(/<p/g)).toHaveLength(2)
  })

  it("turns a lone link into a button", () => {
    expect(html("[See more](https://x.pl)")).toContain("background:#1d4a4c")
    expect(html("[See more](https://x.pl) now")).not.toContain("<table")
  })

  it("leaves no way in for HTML and scripts", () => {
    expect(html('<img src=x onerror="alert(1)">')).not.toContain("<img")
    expect(html("[x](javascript:alert(1))")).not.toContain("href")
    expect(html('[x](https://a.pl/"onclick="y)')).not.toContain('"onclick')
  })

  it("does not mistake arithmetic for italics", () => {
    expect(html("2 * 3 * 4")).toContain("2 * 3 * 4")
  })

  it("has a plain version", () => {
    expect(markdownToText("# Hi\n\n**A** [b](https://x.pl)")).toBe("Hi\n\nA b: https://x.pl")
    expect(htmlToText('<style>p{}</style><p>A &amp; B</p><a href="https://x.pl">go</a>')).toBe("A & B\ngo (https://x.pl)")
  })

  it("picks a readable colour for the button", () => {
    expect(readableOn("#ffffff")).toBe("#000000")
    expect(readableOn("#1d4a4c")).toBe("#ffffff")
  })
})

describe("campaign", () => {
  const campaign = { subject: "News", format: "text" as const, content: "Hello" }

  it("always has the unsubscribe link, in the language of the reader", () => {
    const email = personalize(renderCampaign(campaign, options(), "pl"), "https://shop.pl/u?token=1&x=2")
    expect(email.html).toContain('href="https://shop.pl/u?token=1&amp;x=2"')
    expect(email.html).toContain("Wypisz się")
    expect(email.text).toContain("https://shop.pl/u?token=1&x=2")
    expect(email.html + email.text).not.toContain(UNSUBSCRIBE)
  })

  it("keeps the link in the plain version of your own HTML", () => {
    const text = (content: string) => renderCampaign({ ...campaign, format: "html", content }, options()).text
    expect(text("<a href='{{unsubscribe_url}}'>bye</a>")).toBe(`bye (${UNSUBSCRIBE})`)
    expect(text("<a href={{unsubscribe_url}}>bye</a>").split(UNSUBSCRIBE)).toHaveLength(2)
  })

  it("adds the link to your own HTML only when it is missing", () => {
    const own = (content: string) => renderCampaign({ ...campaign, format: "html", content }, options()).html
    expect(own("<body><p>x</p></body>")).toMatch(/<p>x<\/p><div.*\{\{unsubscribe_url\}\}.*<\/div><\/body>/)
    expect(own('<a href="{{ unsubscribe_url }}">bye</a>')).toBe(`<a href="${UNSUBSCRIBE}">bye</a>`)
  })
})

describe("texts", () => {
  const newsletter = { defaultLocale: "en", messages: { de: { unsubscribe: "Abmelden" }, pl: { unsubscribe: "Rezygnuję" } } }

  it("falls back from the region to the language to the default", () => {
    expect(messagesFor("pl-PL", newsletter, "X").unsubscribe).toBe("Rezygnuję")
    expect(messagesFor("pl", newsletter, "X").confirmButton).toBe("Potwierdzam zapis")
    expect(messagesFor("de", newsletter, "X")).toMatchObject({ locale: "de", unsubscribe: "Abmelden", confirmButton: "Confirm the subscription" })
    expect(messagesFor("fr", newsletter, "X").locale).toBe("en")
    expect(messagesFor(null, newsletter, "Stilne").confirmSubject).toBe("Confirm your subscription to Stilne")
  })

  it("lets a shop write its own confirmation", async () => {
    const own = options({ newsletter: { confirmationEmail: ({ url, locale }: { url: string; locale: string }) => ({ subject: locale, text: url }) } })
    expect(await renderConfirmation(own, { url: "https://x", locale: "pl", email: "a@b.pl" })).toEqual({ subject: "pl", text: "https://x" })
    const usual = await renderConfirmation(options(), { url: "https://x?token=1", locale: "nb", email: "a@b.pl" })
    expect(usual.html).toContain("Bekreft abonnementet")
  })

  it("shows a button on the page only when there is something to do", () => {
    expect(renderPage(options(), "pl", { kind: "confirm", token: 'a"b' })).toContain('value="a&quot;b"')
    expect(renderPage(options(), "pl", { kind: "confirmed" })).not.toContain("<form")
  })
})

describe("Amazon SES", () => {
  it("encodes names outside ASCII", () => {
    expect(encodeAddress("shop@example.com")).toBe("shop@example.com")
    expect(encodeAddress('My "best" shop <a@b.pl>')).toBe('"My best shop" <a@b.pl>')
    expect(encodeAddress("Żółw <a@b.pl>")).toBe(`=?UTF-8?B?${Buffer.from("Żółw").toString("base64")}?= <a@b.pl>`)
    const long = encodeAddress(`${"Ż".repeat(60)} <a@b.pl>`)
    expect(long.split(" ").every((word) => word.length <= 75)).toBe(true)
  })

  it("tells a lost answer from a refusal", () => {
    const code = (name: string, status?: number, message = "", extra = {}) =>
      readError({ name, message, $metadata: { httpStatusCode: status }, ...extra }).code
    expect(code("TooManyRequestsException", 429)).toBe("busy")
    expect(code("Error", undefined, "getaddrinfo", { code: "ENOTFOUND" })).toBe("busy")
    expect(code("AccessDeniedException", 403)).toBe("blocked")
    expect(code("MessageRejected", 400, "Email address is not verified.")).toBe("blocked")
    expect(code("CredentialsProviderError")).toBe("blocked")
    expect(code("BadRequestException", 400, "Illegal address")).toBe("rejected")
    expect(code("TimeoutError")).toBe("unknown")
    expect(code("InternalServiceErrorException", 500)).toBe("unknown")
  })
})
