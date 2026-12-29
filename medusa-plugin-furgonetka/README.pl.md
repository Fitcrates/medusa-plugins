# medusa-plugin-furgonetka

Wysyłka zamówień z Medusy przez [Furgonetka.pl](https://furgonetka.pl): InPost, DPD, DHL, ORLEN Paczka, Pocztex, UPS, GLS, FedEx i Meest z jednego konta, bez osobnej umowy z każdym przewoźnikiem.

[English version](./README.md)

- **Koszyk.** Kurier i punkty odbioru z cenami na żywo, wyszukiwarka punktów i sprawdzenie, czy wybrany punkt istnieje.
- **Etykiety.** Każda realizacja dostaje darmowy szkic przesyłki z ceną. Na stronie zamówienia jednym kliknięciem kupujesz etykietę, drukujesz ją albo anulujesz.
- **Śledzenie.** Zamówienie jest oznaczane jako wysłane, gdy paczkę ma przewoźnik, i jako doręczone, gdy ma ją klient.
- **Ostrożnie z pieniędzmi.** Nic nie jest kupowane bez potwierdzenia ceny, a zgubiona odpowiedź Furgonetki nie kończy się drugą etykietą.
- **Tryb demo.** Wszystko wypróbujesz bez konta.

Wymaga Medusy 2.25 i Node 22.22 lub nowszych.

## Instalacja

```bash
npm install medusa-plugin-furgonetka
```

Dodaj wtyczkę i dostawcę wysyłki do `medusa-config.ts`, z tymi samymi opcjami:

```ts
const furgonetka = {
  clientId: process.env.FURGONETKA_CLIENT_ID,
  clientSecret: process.env.FURGONETKA_CLIENT_SECRET,
  environment: process.env.FURGONETKA_ENVIRONMENT, // "production" (domyślnie) albo "sandbox"
  backendUrl: process.env.MEDUSA_BACKEND_URL,
  sender: { company: "Mój sklep", email: "sklep@example.com", phone: "500600700" },
}

module.exports = defineConfig({
  // ...
  plugins: [{ resolve: "medusa-plugin-furgonetka", options: furgonetka }],
  modules: [
    {
      resolve: "@medusajs/medusa/fulfillment",
      options: {
        providers: [
          { resolve: "@medusajs/medusa/fulfillment-manual", id: "manual" },
          {
            resolve: "medusa-plugin-furgonetka/providers/furgonetka",
            id: "furgonetka",
            options: furgonetka,
          },
        ],
      },
    },
  ],
})
```

`.env`:

```bash
MEDUSA_BACKEND_URL=https://api.example.com
FURGONETKA_CLIENT_ID=
FURGONETKA_CLIENT_SECRET=
FURGONETKA_ENVIRONMENT=production
```

Potem utwórz tabele:

```bash
npx medusa db:migrate
```

Bez kluczy wtyczka jest wyłączona, a sklep startuje normalnie.

## Połączenie konta

1. Utwórz aplikację OAuth na [furgonetka.pl/api/aplikacje-oauth](https://furgonetka.pl/api/aplikacje-oauth). Adres powrotu to `https://<twój backend>/hooks/furgonetka/oauth/callback`; strona ustawień w panelu pokazuje go gotowego do skopiowania.
2. Wpisz identyfikator i sekret aplikacji do zmiennych środowiskowych i uruchom Medusę ponownie.
3. W panelu otwórz **Ustawienia, Furgonetka** i kliknij **Połącz konto**.
4. Zaakceptuj regulaminy przewoźników, z których chcesz korzystać, na [furgonetka.pl/konto/regulaminy](https://furgonetka.pl/konto/regulaminy). Potwierdź też numer telefonu konta. Bez obu tych rzeczy Furgonetka nie sprzeda etykiety.

Tokeny są zapisane w postaci zaszyfrowanej i odnawiają się same.

## Opcje wysyłki

1. Otwórz **Ustawienia, Lokalizacje i wysyłka**, wybierz lokalizację i podłącz do niej dostawcę **Furgonetka**. Adres tej lokalizacji będzie adresem nadawcy na etykietach.
2. Dodaj opcję wysyłki, wybierz dostawcę Furgonetka, a potem usługę, na przykład *InPost Paczkomat* albo *DPD kurier*.
3. Wybierz cenę: **stałą** albo **wyliczaną**, czyli taką, jaką płacisz Furgonetce, zmienioną opcjami `pricing`.

Uzupełnij wagę i wymiary produktów. Gdy ich brakuje, używana jest domyślna paczka, a strona zamówienia prosi o jej sprawdzenie.

## Punkty odbioru w sklepie

Wtyczka Medusy działa na serwerze i w panelu, więc sklep potrzebuje własnego elementu. Gotowy dla Reacta i Next.js jest w paczce: wyszukiwarka z listą najbliższych punktów, a gdy masz klucz, także mapa Furgonetki.

```bash
# w projekcie z create-medusa-app, w jego głównym folderze
cp node_modules/medusa-plugin-furgonetka/storefront/* apps/storefront/src/components/

# gdy serwer i storefront są osobno, w folderze serwera
cp node_modules/medusa-plugin-furgonetka/storefront/* ../storefront/src/components/
```

Pokaż go, gdy wybrana opcja wysyłki prowadzi do punktu, czyli gdy jej `data.delivery` to `"point"`:

```tsx
import { PointPicker, type PickupPoint } from "@/components/PointPicker"
import "@/components/point-picker.css"

const [point, setPoint] = useState<PickupPoint | null>(null)

<PointPicker
  backendUrl={process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL!}
  publishableKey={process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY!}
  service={option.data.service}
  near={`${address.address_1}, ${address.postal_code} ${address.city}`}
  value={point}
  onSelect={setPoint}
  locale="pl"
/>
```

Wyczyść punkt (`setPoint(null)`), gdy klient zmienia przewoźnika albo sposób płatności: paczkomat InPostu nic nie znaczy dla DPD.

Potem wyślij kod punktu razem z metodą wysyłki:

```ts
await sdk.store.cart.addShippingMethod(cart.id, {
  option_id: option.id,
  data: { point_id: point.code },
})
```

Wtyczka sprawdza punkt w Furgonetce i zapisuje jego nazwę i adres przy metodzie wysyłki, jako `data.point_name` i `data.point_address`. Punkt, który nie istnieje, dostaje odpowiedź 400 z komunikatem.

Teksty są po polsku i angielsku, a inne podasz w `texts`. `cod` zostawia tylko punkty z płatnością przy odbiorze. Pliki są Twoje, więc zmieniaj je dowolnie. Adres sklepu musi być w `STORE_CORS`.

### Mapa Furgonetki

Utwórz klienta mapy na [furgonetka.pl/api/mapa/dostep](https://furgonetka.pl/api/mapa/dostep), wpisz tam domeny swojego sklepu, a klucz ustaw jako `mapApiKey`. Przy wyszukiwarce pojawi się przycisk otwierający mapę. Mapa ładuje się dopiero po kliknięciu.

### Własny wybór punktu

```
GET /store/furgonetka/points?service=inpost&q=Kraków Długa 5
GET /store/furgonetka/points?service=dpd,orlen&lat=50.06&lng=19.94&limit=10
```

`q` przyjmuje miasto, adres, kod pocztowy albo kod punktu. Najbliższe punkty są na początku, z adresem, współrzędnymi, odległością w kilometrach i godzinami otwarcia. Z `cod=true` dostaniesz tylko punkty z płatnością przy odbiorze.

`GET /store/furgonetka/config` zwraca dane dla [widgetu mapy](https://furgonetka.pl/api/mapa), a bez klucza `"map": null`.

## Strona zamówienia

Utwórz realizację jak zwykle. Panel Furgonetki pokaże szkic przesyłki z ceną albo to, co trzeba poprawić.

| Akcja | Co robi |
| --- | --- |
| Zmień | Inny przewoźnik, punkt, paczki, ubezpieczenie, zawartość lub pobranie. Furgonetka sprawdza to od razu, za darmo. |
| Zamów za … | Kupuje etykietę w cenie, którą widzisz. Jeśli cena się zmieniła, nic nie zostanie kupione. |
| Etykieta (PDF) | Otwiera etykietę. |
| Anuluj etykietę | Działa, dopóki przewoźnik nie ma paczki. To samo robi anulowanie realizacji. |

Szkic zamówiony w panelu Furgonetki też zostanie rozpoznany. Statusy są sprawdzane co 10 minut, każda przesyłka mniej więcej dwa razy na godzinę.

Zamówienie wysyłane innym dostawcą też możesz nadać Furgonetką: kliknij **Przygotuj przesyłkę** i wybierz przewoźnika. Gdy anulujesz taką realizację, jej etykieta też zostanie anulowana. Jeśli to się nie uda, wtyczka próbuje dalej przez 3 dni, a etykieta zostaje widoczna na stronie zamówienia.

## Opcje

| Opcja | Domyślnie | |
| --- | --- | --- |
| `clientId`, `clientSecret` | | Klucze aplikacji OAuth |
| `environment` | `production` | Albo `sandbox`, z osobnym kontem i kluczami |
| `backendUrl` | `http://localhost:9000` | Publiczny adres Medusy |
| `adminUrl` | `backendUrl` + ścieżka panelu | Tylko gdy panel stoi gdzie indziej |
| `sender` | | `name`, `company`, `email`, `phone`. Przewoźnicy wymagają e-maila i telefonu |
| `parcel` | 1 kg, 30 × 20 × 15 cm | Gdy produkt nie ma wagi lub wymiarów |
| `weightUnit`, `dimensionUnit` | `g`, `cm` | Jednostki w Twoich produktach. Także `kg`, `mm` |
| `contents` | `Zamówienie` | Opis zawartości, do 30 znaków |
| `insure` | `false` | Ubezpieczenie na wartość produktów (zamówienia w PLN) |
| `cod` | | `{ iban, name }`: konto do pobrań |
| `prepare` | `true` | Szkic dla każdej nowej realizacji |
| `autoOrder` | `false` | Kupuje etykietę bez pytania |
| `autoOrderLimit` | `100` | Przy `autoOrder`: droższe przesyłki czekają na człowieka, PLN brutto |
| `markShipped` | `collected` | Albo `ordered` (od razu po etykiecie), albo `never` |
| `markDelivered` | `true` | |
| `labelFormat` | `a6` | Albo `a4` |
| `pricing.basis` | `gross` | Albo `net`: od której ceny Furgonetki liczyć |
| `pricing.markupPercent`, `pricing.markupAmount` | `0` | Twoja marża lub rabat; kwota w PLN |
| `pricing.fallbackAmount` | | Cena, gdy Furgonetka nie odpowie w 8 sekund, PLN. Bez niej wyliczanej opcji nie da się wtedy wybrać. Nie dotyczy paczki, której przewoźnik nie przyjmie |
| `pricing.exchangeRates` | | Ile PLN za jednostkę, na przykład `{ eur: 4.3 }`. Potrzebne do cen wyliczanych w innych walutach |
| `mapApiKey` | | Klucz mapy punktów. Trafia do sklepu, więc ogranicz go do swoich domen |
| `demo` | `false` | Zmyślone przesyłki i etykiety, prawdziwe punkty |
| `timeoutMs` | `15000` | |

Przy `autoOrder` przesyłka z domyślną wagą lub wymiarami i tak czeka na człowieka.

Workflow do użycia we własnym kodzie są w [wersji angielskiej](./README.md#workflows).

## Gdy coś nie działa

| Co widzisz | Co zrobić |
| --- | --- |
| Ustawienia mówią, że wtyczka jest wyłączona | Brakuje klucza albo opcja jest błędna; komunikat mówi która. Po zmianie uruchom Medusę ponownie |
| Furgonetka odrzuca logowanie | Adres powrotu w aplikacji OAuth musi być taki sam jak na stronie ustawień, co do znaku. Klucze z sandboxa działają tylko z `environment: "sandbox"` |
| Nie ma Furgonetki wśród dostawców opcji wysyłki | Podłącz ją do lokalizacji w **Lokalizacje i wysyłka** |
| Wyliczanej opcji nie da się wybrać | Furgonetka nie ma ceny dla tego adresu lub paczki albo waluta nie ma kursu w `pricing.exchangeRates` |
| Lista punktów się nie wczytuje | Dodaj adres sklepu do `STORE_CORS` i sprawdź klucz publiczny |
| Mapa otwiera się bez punktów | Domeny nie ma na liście klienta mapy |
| „This shipment was made in another environment” | Przesyłka powstała w trybie demo, w sandboxie albo dla innej firmy. Kliknij **Zmień** i zapisz: powstanie nowa na podłączonym koncie |
| „Another action on this shipment is not finished yet” | Pracuje nad nią ktoś inny albo zadanie w tle. Spróbuj za minutę |
| Strona zamówienia prosi o e-mail lub telefon | Uzupełnij `sender` i adres lokalizacji |

## Warto wiedzieć

- Przewoźnicy pobierają gotówkę tylko za ubezpieczone paczki, więc przy pobraniu ubezpieczenie rośnie co najmniej do tej kwoty. Jest w cenie, którą potwierdzasz.
- Furgonetka pobiera pieniądze z salda konta albo tak, jak mówi Twoja umowa. Wtyczka nie widzi danych płatniczych.
- Zanim połączysz konto, ceny wyliczane pochodzą z publicznego cennika Furgonetki.
- Cena jest odczytywana jeszcze raz tuż przed zakupem i musi być taka, jaką potwierdziłeś. Samo polecenie zakupu w Furgonetce nie ma limitu ceny, więc nie da się wychwycić szkicu zmienionego w jej panelu dokładnie w tej sekundzie.
- Po zgubionej odpowiedzi przesyłka zostaje w stanie „Zamawianie”, aż Furgonetka powie, co się stało, a gdy nic o niej nie wie, do 5 minut. W tym czasie nikt jej nie zmieni ani nie anuluje.
- Etykiety zwrotne nie są tworzone.
- Przy kilku instancjach Medusy użyj wspólnego modułu blokad (Redis albo Postgres).

## Licencja

MIT. To nie jest oficjalny produkt Furgonetki; nazwy przewoźników należą do ich właścicieli.
