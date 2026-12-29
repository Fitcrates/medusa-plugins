# medusa-plugin-amazon-ses

Newsletter i e-maile dla Medusy v2 przez [Amazon SES](https://aws.amazon.com/ses/). Kampanie piszesz w panelu Medusy, lista zostaje w Twojej bazie, a Amazon bierze około 0,10 USD za 1000 wiadomości.

[English version](./README.md)

- **Newsletter.** Zapis z potwierdzeniem ze skrzynki, dowód zgody, wypisanie jednym kliknięciem.
- **Kampanie.** Edytor z podglądem na żywo, wiadomość testowa, wysyłka od razu lub później, wstrzymywanie i wyniki: doręczone, otwarte, kliknięte, zwrócone.
- **Dba o reputację.** Trzyma się limitów konta, zatrzymuje się, gdy wraca zbyt wiele wiadomości, i nie pisze do osób, które się wypisały, zgłosiły spam lub mają niedziałający adres.
- **Nigdy dwa razy.** Gdy odpowiedź Amazona się zgubi, wiadomość dostaje status „niepewne” zamiast ponownej wysyłki.
- **Także inne e-maile.** Dostawca powiadomień do potwierdzeń zamówień i wszystkiego, co wysyłasz z kodu. Możesz go pominąć i zostawić do tego Resend albo innego dostawcę.

Wymaga Medusy 2.25 i Node 22.22 lub nowszych.

## Instalacja

```bash
npm install medusa-plugin-amazon-ses
```

`medusa-config.ts`:

```ts
module.exports = defineConfig({
  // ...
  plugins: [
    {
      resolve: "medusa-plugin-amazon-ses",
      options: {
        region: process.env.SES_REGION,
        accessKeyId: process.env.SES_ACCESS_KEY_ID,
        secretAccessKey: process.env.SES_SECRET_ACCESS_KEY,
        from: "Mój sklep <newsletter@example.com>",
        configurationSet: process.env.SES_CONFIGURATION_SET,
        topicArn: process.env.SES_TOPIC_ARN,
        backendUrl: process.env.MEDUSA_BACKEND_URL,
        newsletter: {
          defaultLocale: "pl",
          brand: {
            name: "Mój sklep",
            url: "https://example.com",
            logoUrl: "https://example.com/logo.png",
            color: "#1d4a4c",
            address: "Mój sklep sp. z o.o., ul. Długa 1, 00-001 Warszawa",
          },
        },
      },
    },
  ],
})
```

`.env`:

```bash
MEDUSA_BACKEND_URL=https://api.example.com
SES_REGION=eu-central-1
SES_ACCESS_KEY_ID=
SES_SECRET_ACCESS_KEY=
SES_CONFIGURATION_SET=
SES_TOPIC_ARN=
```

Potem utwórz tabele:

```bash
npx medusa db:migrate
```

Bez kluczy wtyczka jest wyłączona, a sklep startuje normalnie. Żeby się najpierw rozejrzeć, ustaw `demo: true`: każda wiadomość liczy się jako wysłana i nic nie wychodzi z serwera.

## Konfiguracja Amazon SES

1. **Zweryfikuj domenę** w konsoli SES, w regionie, którego używasz, i dodaj pokazane rekordy DNS.
2. **Poproś o dostęp produkcyjny.** Nowe konto działa w trybie sandbox i pisze tylko na zweryfikowane adresy.
3. **Utwórz klucz** użytkownika IAM z uprawnieniami `ses:SendEmail`, `ses:SendRawEmail`, `ses:GetAccount` i `ses:GetEmailIdentity`.
4. **Włącz zwroty i skargi.** Bez nich dalej piszesz na nieistniejące adresy i Amazon może zablokować konto.
   - Utwórz standardowy temat w Amazon SNS i wpisz jego ARN do `topicArn`. Uruchom Medusę ponownie.
   - W SES utwórz configuration set z tym tematem jako miejscem zdarzeń. Wybierz doręczenia, zwroty, skargi i odrzucenia, a jeśli chcesz, także otwarcia i kliknięcia. Nazwę wpisz do `configurationSet`.
   - W SNS zasubskrybuj temat adresem `https://<twój backend>/hooks/amazon-ses/sns`, protokół HTTPS. Wtyczka potwierdzi to sama.

Zakładka **Ustawienia** newslettera w panelu pokazuje, czego jeszcze brakuje.

Klucz, który może tylko wysyłać (`ses:SendEmail`), też działa. Wtyczka nie odczyta wtedy limitów konta i wysyła jedną wiadomość na sekundę, więc ustaw `newsletter.ratePerSecond`.

> Otwarcia i kliknięcia śledzi Amazon, pikselem i zmienionymi linkami. W UE może to wymagać zgody, więc są wyłączone, dopóki ich nie wybierzesz.

## Formularz zapisu

Wtyczka Medusy działa na serwerze i w panelu, więc sklep potrzebuje własnego elementu. Gotowy formularz dla Reacta i Next.js jest w paczce:

```bash
# w projekcie z create-medusa-app, w jego głównym folderze
cp node_modules/medusa-plugin-amazon-ses/storefront/* apps/storefront/src/components/

# gdy serwer i storefront są osobno, w folderze serwera
cp node_modules/medusa-plugin-amazon-ses/storefront/* ../storefront/src/components/
```

```tsx
import { NewsletterForm } from "@/components/Newsletter"
import "@/components/newsletter.css"

<NewsletterForm
  backendUrl={process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL!}
  publishableKey={process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY!}
  locale="pl"
  source="stopka"
/>
```

Teksty są po polsku, angielsku i norwesku, a inne podasz w `texts`. Zdanie ze zgodą zapisuje się przy adresie dokładnie w takim brzmieniu, w jakim było pokazane. Pliki są Twoje, więc zmieniaj je dowolnie. Adres sklepu musi być w `STORE_CORS`.

Własny formularz wysyła takie zapytanie:

```ts
await sdk.client.fetch("/store/newsletter", {
  method: "POST",
  body: {
    email,
    locale: "pl",
    source: "stopka",
    consent_text: "Chcę dostawać nowości i oferty e-mailem. Mogę się wypisać w każdej chwili.",
  },
})
```

Odpowiedź to zawsze `202 { "accepted": true }`, także dla adresu, który już jest na liście, więc nikt nie sprawdzi, kto jest Twoim subskrybentem. Osoba dostaje wiadomość z linkiem ważnym 3 dni. Niepotwierdzone adresy znikają po 30 dniach.

Jeśli formularz znajdą roboty, dodaj limit zapytań albo captchę. W ostateczności wtyczka wysyła najwyżej `maxConfirmationsPerHour` potwierdzeń na godzinę i jedno na adres w ciągu 10 minut. Te ponad limit czekają do doby i wychodzą same, podobnie jak wtedy, gdy Amazon nie może ich przyjąć.

Zgoda należy do linku, który ją potwierdza: dopóki jeden czeka w skrzynce, kolejny zapis z tym adresem niczego nie zmienia. Adresu, który nie działa albo zgłosił spam, nie da się zapisać ponownie, dopóki ktoś nie wybierze **Dopuść ponownie** na liście subskrybentów.

### Konto klienta

Z tokenem lub sesją klienta:

| | |
| --- | --- |
| `GET /store/customers/me/newsletter` | `{ "status": "none" }` albo `pending`, `subscribed`, `unsubscribed` … |
| `POST /store/customers/me/newsletter` | Zapisuje adres konta |
| `DELETE /store/customers/me/newsletter` | Wypisuje go |

### Własne strony

Linki z wiadomości prowadzą do prostych stron na serwerze Medusy. Żeby użyć stron sklepu, ustaw ich adresy; `?token=` doda się samo:

```ts
newsletter: {
  confirmUrl: "https://example.com/{locale}/newsletter/confirm",
  unsubscribeUrl: "https://example.com/{locale}/newsletter/unsubscribe",
}
```

Takiej stronie wystarczy `NewsletterLink` z tego samego pliku:

```tsx
// app/pl/newsletter/confirm/page.tsx
import { NewsletterLink } from "@/components/Newsletter"

export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = "" } = await searchParams
  return (
    <NewsletterLink
      action="confirm" // or "unsubscribe"
      token={token}
      backendUrl={process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL!}
      publishableKey={process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY!}
      locale="pl"
    />
  )
}
```

Bez niego: pokaż przycisk, a po kliknięciu wyślij `{ "token": "…" }` do `POST /store/newsletter/confirm` albo `POST /store/newsletter/unsubscribe`. Nie rób tego przy otwarciu strony, bo programy pocztowe same otwierają linki, żeby je sprawdzić.

## Kampanie

Otwórz **Newsletter** w panelu. Kampanie tekstowe używają prostego Markdownu i wyglądu z opcji `brand`:

```md
# Zima już jest

W sklepie są nowe **wełniane swetry**.

- darmowa dostawa
- 30 dni na zwrot

![Czerwony sweter](https://example.com/sweter.jpg)

[Zobacz kolekcję](https://example.com/zima)
```

Link sam w akapicie staje się przyciskiem. Do własnego projektu wybierz **Własny HTML** i wstaw `{{unsubscribe_url}}` tam, gdzie ma być link do wypisania.

Wysyłka rusza w ciągu minuty i idzie w tle, z 80% szybkości, na jaką pozwala konto. Jedna dziesiąta dziennego limitu zostaje dla innych wiadomości sklepu. Przy limicie kampania czeka i rusza dalej sama.

Kampanie potrzebują w `backendUrl` publicznego adresu `https` Medusy, bo programy pocztowe wywołują go, żeby kogoś wypisać. Z innym adresem wyślesz tylko wiadomość próbną.

Import przyjmuje każdy plik CSV z adresami. Osoby, które już są na liście, zachowują swój status, więc stary plik nie przywróci nikogo, kto się wypisał.

## E-maile z kodu

Dodaj dostawcę do modułu powiadomień:

```ts
{
  resolve: "@medusajs/medusa/notification",
  options: {
    providers: [
      {
        resolve: "medusa-plugin-amazon-ses/providers/ses",
        id: "ses",
        options: {
          channels: ["email"],
          ...ses, // te same opcje co wtyczka
          templates: {
            "order-placed": ({ order }) => ({
              subject: `Zamówienie nr ${order.display_id}`,
              html: `<p>Dziękujemy za zamówienie.</p>`,
            }),
          },
        },
      },
    ],
  },
}
```

```ts
await notificationModuleService.createNotifications({
  to: order.email,
  channel: "email",
  template: "order-placed",
  data: { order },
})
```

Zamiast szablonu możesz podać `content: { subject, html, text }`. Załączniki działają jak w dokumentacji Medusy. `provider_data` przyjmuje `reply_to`, `headers` i `configuration_set`.

Medusa pozwala na jednego dostawcę na kanał. Żeby zostawić innego do e-maili o zamówieniach, pomiń tego dostawcę albo daj mu własny kanał, na przykład `marketing`. Newsletter działa bez niego.

## Opcje

| Opcja | Domyślnie | |
| --- | --- | --- |
| `region` | | Na przykład `eu-central-1` |
| `accessKeyId`, `secretAccessKey` | | Klucz użytkownika IAM |
| `useDefaultCredentials` | `false` | Bierze uprawnienia z maszyny, na przykład z roli |
| `from` | | `Nazwa <adres>`, zweryfikowany w SES |
| `replyTo` | | |
| `configurationSet` | | Potrzebny do zdarzeń |
| `topicArn` | | Temat SNS ze zdarzeniami. Bez niego webhook jest zamknięty |
| `backendUrl` | `http://localhost:9000` | Publiczny adres Medusy. Kampanie wymagają `https` |
| `templates` | | Funkcje tworzące e-maile dostawcy |
| `demo` | `false` | |
| `timeoutMs` | `15000` | |
| `newsletter.from`, `.replyTo`, `.configurationSet` | jak wyżej | Gdy newsletter ma się różnić od innych e-maili |
| `newsletter.brand` | | `name`, `url`, `logoUrl`, `color`, `address` |
| `newsletter.defaultLocale` | `en` | Dla osób bez zapisanego języka |
| `newsletter.messages` | | Teksty innych języków albo własne zamiast wbudowanych: `{ de: { unsubscribe: "Abmelden", … } }` |
| `newsletter.doubleOptIn` | `true` | |
| `newsletter.confirmationEmail` | | `({ url, locale, email }) => ({ subject, html, text })` |
| `newsletter.confirmUrl`, `.unsubscribeUrl` | | Strony Twojego sklepu |
| `newsletter.maxConfirmationsPerHour` | `300` | |
| `newsletter.ratePerSecond` | 80% limitu konta | |
| `newsletter.maxBounceRate` | `0.08` | Powyżej tego kampania się wstrzymuje |

Zdarzenia i workflow do własnego kodu są w [wersji angielskiej](./README.md#events-and-workflows).

## Gdy coś nie działa

| Co widzisz | Co zrobić |
| --- | --- |
| Newsletter mówi, że wtyczka jest wyłączona | Brakuje klucza albo opcja jest błędna; komunikat mówi która. Po zmianie uruchom Medusę ponownie |
| `Email address is not verified` | Zweryfikuj domenę w tym samym regionie co `region`. W trybie sandbox odbiorca też musi być zweryfikowany |
| `not authorized to perform ses:SendEmail` | Uprawnienia IAM nie obejmują tego nadawcy albo configuration setu |
| Nikt nie dostaje potwierdzenia | Zajrzyj do logu Medusy i do spamu. Jeden adres dostaje jedno potwierdzenie na 10 minut |
| Kampania jest wstrzymana | Powód jest na jej stronie. Usuń go i kliknij wznowienie. Udział zwrotów liczy się wtedy od nowa |
| Kampanii nie da się wysłać z powodu `backendUrl` | Ustaw publiczny adres `https` Medusy |
| Wyniki stoją na zerze | Subskrypcja SNS nie jest potwierdzona albo `configurationSet` nie ma miejsca zdarzeń |
| Formularz nie działa ze sklepu | Dodaj adres sklepu do `STORE_CORS` i sprawdź klucz publiczny |

Zwroty i skargi przetestujesz bez szkody, pisząc na `bounce@simulator.amazonses.com` i `complaint@simulator.amazonses.com`.

## Dane osobowe

- Przy każdym subskrybencie wtyczka trzyma adres, język, źródło, treść zgody i daty. Bez adresu IP.
- Usunięcie subskrybenta jest trwałe. Wyniki kampanii nie zawierają adresów, także w opisach błędów.
- Gdy klient z kontem zostaje usunięty w Medusie, znika też jego zapis.

Jeśli klient może pobrać ze sklepu swoje dane, dołącz do nich zapis (od wersji 0.1.1):

```ts
const { data } = await query.graph({
  entity: "ses_newsletter_subscriber",
  fields: ["status", "source", "consent_text", "consented_at", "confirmed_at", "unsubscribed_at"],
  filters: { email: customer.email.toLowerCase() },
})
```

Przy kilku instancjach Medusy użyj wspólnego modułu blokad (Redis albo Postgres).

## Licencja

MIT. To nie jest oficjalny produkt Amazona.
