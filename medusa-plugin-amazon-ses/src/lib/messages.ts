/** Everything a subscriber reads besides the campaign itself. `{shop}` is the name of the brand. */
export type Messages = {
  confirmSubject: string
  confirmTitle: string
  confirmText: string
  confirmButton: string
  confirmIgnore: string
  /** The page behind the link, where the person presses the button. */
  confirmPageText: string
  confirmedTitle: string
  confirmedText: string
  why: string
  unsubscribe: string
  unsubscribeTitle: string
  unsubscribeText: string
  unsubscribeButton: string
  unsubscribedTitle: string
  unsubscribedText: string
  invalidTitle: string
  invalidText: string
}

const en: Messages = {
  confirmSubject: "Confirm your subscription to {shop}",
  confirmTitle: "One more step",
  confirmText: "Confirm that you want to get the newsletter of {shop} at this address.",
  confirmButton: "Confirm the subscription",
  confirmIgnore: "If you didn't ask for it, ignore this e-mail. Nothing will be sent.",
  confirmPageText: "Do you want to get the newsletter of {shop}?",
  confirmedTitle: "You are subscribed",
  confirmedText: "Thank you. You can unsubscribe with the link in every e-mail.",
  why: "You get this e-mail because you subscribed to the newsletter of {shop}.",
  unsubscribe: "Unsubscribe",
  unsubscribeTitle: "Unsubscribe",
  unsubscribeText: "Do you want to stop getting the newsletter of {shop}?",
  unsubscribeButton: "Unsubscribe me",
  unsubscribedTitle: "You are unsubscribed",
  unsubscribedText: "You will not get the newsletter any more.",
  invalidTitle: "This link doesn't work",
  invalidText: "It has expired or was used already. Subscribe again to get a new one.",
}

const pl: Messages = {
  confirmSubject: "Potwierdź zapis do newslettera {shop}",
  confirmTitle: "Jeszcze jeden krok",
  confirmText: "Potwierdź, że chcesz dostawać newsletter {shop} na ten adres.",
  confirmButton: "Potwierdzam zapis",
  confirmIgnore: "Jeśli to pomyłka, zignoruj tę wiadomość. Nic więcej nie wyślemy.",
  confirmPageText: "Czy chcesz dostawać newsletter {shop}?",
  confirmedTitle: "Zapis potwierdzony",
  confirmedText: "Dziękujemy. Możesz się wypisać linkiem w każdej wiadomości.",
  why: "Dostajesz tę wiadomość, bo zapisano ten adres do newslettera {shop}.",
  unsubscribe: "Wypisz się",
  unsubscribeTitle: "Wypisanie z newslettera",
  unsubscribeText: "Czy nie chcesz już dostawać newslettera {shop}?",
  unsubscribeButton: "Wypisz mnie",
  unsubscribedTitle: "Wypisano z newslettera",
  unsubscribedText: "Nie wyślemy już newslettera na ten adres.",
  invalidTitle: "Ten link nie działa",
  invalidText: "Wygasł albo został już użyty. Zapisz się ponownie, aby dostać nowy.",
}

const nb: Messages = {
  confirmSubject: "Bekreft abonnementet ditt på nyhetsbrevet fra {shop}",
  confirmTitle: "Ett steg til",
  confirmText: "Bekreft at du vil motta nyhetsbrevet fra {shop} på denne adressen.",
  confirmButton: "Bekreft abonnementet",
  confirmIgnore: "Hvis du ikke har bedt om dette, kan du se bort fra e-posten. Vi sender ikke noe mer.",
  confirmPageText: "Vil du motta nyhetsbrevet fra {shop}?",
  confirmedTitle: "Du abonnerer nå",
  confirmedText: "Takk. Du kan melde deg av med lenken i hver e-post.",
  why: "Du får denne e-posten fordi du abonnerer på nyhetsbrevet fra {shop}.",
  unsubscribe: "Meld deg av",
  unsubscribeTitle: "Meld deg av",
  unsubscribeText: "Vil du slutte å motta nyhetsbrevet fra {shop}?",
  unsubscribeButton: "Meld meg av",
  unsubscribedTitle: "Du er meldt av",
  unsubscribedText: "Du får ikke nyhetsbrevet lenger.",
  invalidTitle: "Lenken virker ikke",
  invalidText: "Den er utløpt eller allerede brukt. Meld deg på igjen for å få en ny.",
}

const BUILT_IN: Record<string, Messages> = { en, pl, nb, no: nb }

/** `pl-PL` finds `pl`; an unknown language gets the default one, then English. */
export function messagesFor(
  locale: string | null | undefined,
  { defaultLocale, messages }: { defaultLocale: string; messages: Record<string, Partial<Messages>> },
  shop: string
): Messages & { locale: string } {
  const known = { ...BUILT_IN, ...messages }
  const candidates = [locale, locale?.split("-")[0], defaultLocale, defaultLocale.split("-")[0]]
  const code = candidates.find((entry): entry is string => Boolean(entry && known[entry])) ?? "en"
  const texts = { ...en, ...BUILT_IN[code.split("-")[0]], ...BUILT_IN[code], ...messages[code] }
  const filled = Object.fromEntries(
    Object.entries(texts).map(([key, text]) => [key, String(text).replaceAll("{shop}", shop).replace(/\s+([?.])/g, "$1")])
  ) as Messages
  return { ...filled, locale: code }
}
