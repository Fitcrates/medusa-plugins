"use client"

import { useId, useState, type FormEvent } from "react"

/** Copy this file and newsletter.css into your storefront. It needs only React. */

const TEXTS = {
  en: {
    email: "E-mail address",
    consent: "I want to get news and offers by e-mail. I can unsubscribe at any time.",
    subscribe: "Subscribe",
    check: "Check your mailbox and press the button in our e-mail.",
    invalid: "Check the e-mail address.",
    failed: "Something went wrong. Try again in a moment.",
    confirm: "Confirm the subscription",
    confirmed: "You are subscribed. Thank you!",
    unsubscribe: "Unsubscribe",
    unsubscribed: "You are unsubscribed. We won't write to you any more.",
    badLink: "This link has expired or was used already.",
  },
  pl: {
    email: "Adres e-mail",
    consent: "Chcę dostawać nowości i oferty e-mailem. Mogę się wypisać w każdej chwili.",
    subscribe: "Zapisz się",
    check: "Sprawdź skrzynkę i kliknij przycisk w naszej wiadomości.",
    invalid: "Sprawdź adres e-mail.",
    failed: "Coś poszło nie tak. Spróbuj ponownie za chwilę.",
    confirm: "Potwierdź zapis",
    confirmed: "Zapis potwierdzony. Dziękujemy!",
    unsubscribe: "Wypisz mnie",
    unsubscribed: "Adres został wypisany. Nie będziemy już pisać.",
    badLink: "Ten link wygasł albo został już użyty.",
  },
  nb: {
    email: "E-postadresse",
    consent: "Jeg vil få nyheter og tilbud på e-post. Jeg kan melde meg av når som helst.",
    subscribe: "Meld meg på",
    check: "Sjekk innboksen og trykk på knappen i e-posten vår.",
    invalid: "Sjekk e-postadressen.",
    failed: "Noe gikk galt. Prøv igjen om litt.",
    confirm: "Bekreft påmeldingen",
    confirmed: "Du er påmeldt. Takk!",
    unsubscribe: "Meld meg av",
    unsubscribed: "Du er meldt av. Vi skriver ikke til deg igjen.",
    badLink: "Lenken er utløpt eller allerede brukt.",
  },
}

export type NewsletterTexts = (typeof TEXTS)["en"]

type Shared = {
  backendUrl: string
  publishableKey: string
  /** Language of the texts here and of the e-mails. */
  locale?: string
  /** Other words, or another language. */
  texts?: Partial<NewsletterTexts>
}

const textsFor = (locale: string, texts?: Partial<NewsletterTexts>): NewsletterTexts => ({
  ...(TEXTS[locale.slice(0, 2) as keyof typeof TEXTS] ?? TEXTS.en),
  ...texts,
})

/** The status of the answer, or 0 when there was none. */
const post = ({ backendUrl, publishableKey }: Shared, path: string, body: Record<string, unknown>): Promise<number> =>
  fetch(new URL(`/store/newsletter${path}`, backendUrl), {
    method: "POST",
    headers: { "content-type": "application/json", "x-publishable-api-key": publishableKey },
    body: JSON.stringify(body),
  }).then(
    (response) => response.status,
    () => 0
  )

/** `source` says where the form is, for example "footer". It is kept with the consent. */
export function NewsletterForm({ source, ...shared }: Shared & { source?: string }) {
  const { locale = "en", texts } = shared
  const t = textsFor(locale, texts)
  const id = useId()
  const [state, setState] = useState<"ready" | "sending" | "done" | "invalid" | "failed">("ready")

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const email = String(new FormData(event.currentTarget).get("email")).trim()
    setState("sending")
    // The exact words shown here are saved as proof of what the person agreed to.
    const status = await post(shared, "", { email, locale, consent_text: t.consent, ...(source ? { source } : {}) })
    setState(status === 202 ? "done" : status === 400 ? "invalid" : "failed")
  }

  if (state === "done") {
    return (
      <p className="ses-news" role="status">
        {t.check}
      </p>
    )
  }
  const problem = state === "invalid" || state === "failed" ? t[state] : null
  return (
    // "post", so a click before the page is ready doesn't put the e-mail in the address bar.
    <form className="ses-news" method="post" onSubmit={submit}>
      <label className="ses-news__label" htmlFor={`${id}-email`}>
        {t.email}
      </label>
      <div className="ses-news__bar">
        <input
          id={`${id}-email`}
          className="ses-news__email"
          type="email"
          name="email"
          autoComplete="email"
          maxLength={254}
          required
          aria-describedby={`${id}-consent ${id}-problem`}
          aria-invalid={state === "invalid"}
        />
        <button type="submit" className="ses-news__button" disabled={state === "sending"}>
          {t.subscribe}
        </button>
      </div>
      <p id={`${id}-problem`} className="ses-news__problem" role="alert">
        {problem}
      </p>
      <p id={`${id}-consent`} className="ses-news__consent">
        {t.consent}
      </p>
    </form>
  )
}

/**
 * For your own pages behind `confirmUrl` and `unsubscribeUrl`; `token` comes from the address.
 * Nothing happens until the button is pressed, because mail programs open links to scan them.
 */
export function NewsletterLink({ action, token, ...shared }: Shared & { action: "confirm" | "unsubscribe"; token: string }) {
  const { locale = "en", texts } = shared
  const t = textsFor(locale, texts)
  const [state, setState] = useState<"ready" | "sending" | "done" | "badLink" | "failed">(token ? "ready" : "badLink")

  const press = async () => {
    setState("sending")
    const status = await post(shared, `/${action}`, { token })
    setState(status === 200 ? "done" : status === 400 ? "badLink" : "failed")
  }

  return (
    <div className="ses-news">
      <p className="ses-news__status" role="status">
        {state === "done" && t[action === "confirm" ? "confirmed" : "unsubscribed"]}
        {(state === "badLink" || state === "failed") && t[state]}
      </p>
      {state !== "done" && state !== "badLink" && (
        <button type="button" className="ses-news__button" disabled={state === "sending"} onClick={press}>
          {t[action]}
        </button>
      )}
    </div>
  )
}
