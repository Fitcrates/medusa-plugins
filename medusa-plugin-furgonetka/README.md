# medusa-plugin-furgonetka

Ship Medusa orders with [Furgonetka.pl](https://furgonetka.pl), the Polish shipping broker: InPost, DPD, DHL, ORLEN Paczka, Pocztex, UPS, GLS, FedEx and Meest from one account, without a contract with each carrier.

[Polska wersja](./README.pl.md)

- **Checkout.** Courier and pickup point options with live prices, point search, and a check that the chosen point exists.
- **Labels.** Every fulfillment gets a free draft with its price. One click on the order page buys the label, prints it or cancels it.
- **Tracking.** The order is marked as shipped when the carrier has the parcel and as delivered when the customer has it.
- **Careful with money.** Nobody is charged without confirming the price, and a lost answer from Furgonetka never leads to a second label.
- **Demo mode.** Try all of it without an account.

Requires Medusa 2.25 and Node 22.22, or newer.

## Install

```bash
npm install medusa-plugin-furgonetka
```

Add the plugin and its fulfillment provider to `medusa-config.ts`, both with the same options:

```ts
const furgonetka = {
  clientId: process.env.FURGONETKA_CLIENT_ID,
  clientSecret: process.env.FURGONETKA_CLIENT_SECRET,
  environment: process.env.FURGONETKA_ENVIRONMENT, // "production" (default) or "sandbox"
  backendUrl: process.env.MEDUSA_BACKEND_URL,
  sender: { company: "My shop", email: "shop@example.com", phone: "500600700" },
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

Then create the tables:

```bash
npx medusa db:migrate
```

Without the keys the plugin stays off and the shop starts as usual.

## Connect the account

1. Create an OAuth application at [furgonetka.pl/api/aplikacje-oauth](https://furgonetka.pl/api/aplikacje-oauth). The return address is `https://<your backend>/hooks/furgonetka/oauth/callback`; the settings page in the admin shows it ready to copy.
2. Put the client ID and secret in the environment and restart Medusa.
3. In the admin open **Settings, Furgonetka** and press **Connect the account**.
4. Accept the terms of the carriers you want to use at [furgonetka.pl/konto/regulaminy](https://furgonetka.pl/konto/regulaminy). Also confirm the phone number of the account. Without both Furgonetka doesn't sell labels.

The tokens are stored encrypted and renewed by themselves.

## Add shipping options

1. Open **Settings, Locations & Shipping**, choose the location and connect the **Furgonetka** provider to it. The address of this location is the sender's address on labels.
2. Create a shipping option, choose Furgonetka as the provider and then the service, for example *InPost Paczkomat* or *DPD kurier*.
3. Pick the price: **fixed**, or **calculated** to charge what Furgonetka charges you, changed by the `pricing` options.

Fill in the weight and size of your products. When one has none, the default parcel is used, and the order page asks you to check it.

## Pickup points in the storefront

A Medusa plugin runs on the server and in the admin, so the storefront needs a piece of its own. A ready one for React and Next.js is in the package: a search with a list of the nearest points, and Furgonetka's map when you have a key for it.

```bash
# in a project from create-medusa-app, in its main folder
cp node_modules/medusa-plugin-furgonetka/storefront/* apps/storefront/src/components/

# with the server and the storefront apart, in the folder of the server
cp node_modules/medusa-plugin-furgonetka/storefront/* ../storefront/src/components/
```

Show it when the chosen shipping option leads to a point, which is when its `data.delivery` is `"point"`:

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
  locale="en"
/>
```

Clear the point (`setPoint(null)`) when the customer changes the carrier or the way of paying: a locker of InPost means nothing to DPD.

Then send the code of the point with the shipping method:

```ts
await sdk.store.cart.addShippingMethod(cart.id, {
  option_id: option.id,
  data: { point_id: point.code },
})
```

The plugin checks the point with Furgonetka and stores its name and address on the shipping method, as `data.point_name` and `data.point_address`. A point that doesn't exist gets a 400 with a message.

The texts are in English and Polish; other words go in `texts`. `cod` leaves only the points that take cash on delivery. The files are yours, so change them as you like. The address of the storefront has to be in `STORE_CORS`.

### Furgonetka's map

Create a map client at [furgonetka.pl/api/mapa/dostep](https://furgonetka.pl/api/mapa/dostep), list the domains of your storefront there and set its key as `mapApiKey`. The picker then shows a button that opens the map. The map is loaded on the first click, not before.

### Your own picker

```
GET /store/furgonetka/points?service=inpost&q=Kraków Długa 5
GET /store/furgonetka/points?service=dpd,orlen&lat=50.06&lng=19.94&limit=10
```

`q` takes a town, an address, a postcode or the code of a point. The nearest points come first, with their address, coordinates, distance in kilometres and opening hours. Add `cod=true` for points that take cash on delivery.

`GET /store/furgonetka/config` returns what the [map widget](https://furgonetka.pl/api/mapa) needs, or `"map": null` without a key.

## On the order page

Create a fulfillment as usual. The Furgonetka panel then shows a draft with its price, or what has to be corrected.

| Action | What it does |
| --- | --- |
| Change | Another carrier, point, parcels, insurance, contents or cash on delivery. Checked by Furgonetka at once, free. |
| Order for … | Buys the label at the price you see. If the price has changed, nothing is bought. |
| Label (PDF) | Opens the label. |
| Cancel the label | Works until the carrier has the parcel. Canceling the fulfillment does the same. |

A draft ordered in the Furgonetka panel is picked up too. Statuses are checked every 10 minutes, each shipment about twice an hour.

An order sent with another provider can also go through Furgonetka: press **Prepare a shipment** and choose the carrier. When you cancel such a fulfillment, its label is canceled too. If that fails, the plugin keeps trying for 3 days and the label stays in sight on the order page.

## Options

| Option | Default | |
| --- | --- | --- |
| `clientId`, `clientSecret` | | Keys of the OAuth application |
| `environment` | `production` | Or `sandbox`, which has separate accounts and keys |
| `backendUrl` | `http://localhost:9000` | Public address of Medusa |
| `adminUrl` | `backendUrl` + admin path | Only when the admin is hosted elsewhere |
| `sender` | | `name`, `company`, `email`, `phone`. Carriers need the e-mail and phone |
| `parcel` | 1 kg, 30 × 20 × 15 cm | Used when a product has no weight or size |
| `weightUnit`, `dimensionUnit` | `g`, `cm` | What the numbers in your products mean. Also `kg`, `mm` |
| `contents` | `Zamówienie` | Description of the parcel, up to 30 characters |
| `insure` | `false` | Insure for the value of the products (orders in PLN) |
| `cod` | | `{ iban, name }`: the account for cash on delivery |
| `prepare` | `true` | Prepare a draft for every new fulfillment |
| `autoOrder` | `false` | Buy the label without asking |
| `autoOrderLimit` | `100` | With `autoOrder`: dearer shipments wait for a person, PLN gross |
| `markShipped` | `collected` | Or `ordered` (as soon as there is a label), or `never` |
| `markDelivered` | `true` | |
| `labelFormat` | `a6` | Or `a4` |
| `pricing.basis` | `gross` | Or `net`: which of Furgonetka's prices to start from |
| `pricing.markupPercent`, `pricing.markupAmount` | `0` | Your margin or discount; the amount is in PLN |
| `pricing.fallbackAmount` | | Charged when Furgonetka does not answer within 8 seconds, PLN. Without it a calculated option can't be chosen then. Not used for a parcel that the carrier refuses |
| `pricing.exchangeRates` | | PLN for one unit, for example `{ eur: 4.3 }`. Needed for calculated prices in other currencies |
| `mapApiKey` | | Key of the points map. The storefront gets it, so limit it to your domains |
| `demo` | `false` | Invented shipments and labels, real points |
| `timeoutMs` | `15000` | |

With `autoOrder`, a shipment whose weight or size was guessed still waits for a person.

## Workflows

```ts
import {
  prepareFurgonetkaShipmentWorkflow,
  orderFurgonetkaShipmentWorkflow,
  cancelFurgonetkaShipmentWorkflow,
  syncFurgonetkaShipmentsWorkflow,
} from "medusa-plugin-furgonetka/workflows"

const { result: draft } = await prepareFurgonetkaShipmentWorkflow(container).run({
  input: { order_id, fulfillment_id, changes: { service: "dpd", delivery: "address" } },
})
await orderFurgonetkaShipmentWorkflow(container).run({
  input: { id: draft.id, price_gross: draft.price_gross },
})
```

## When something doesn't work

| What you see | What to do |
| --- | --- |
| Settings say the plugin is off | A key is missing or an option is wrong; the message names it. Restart Medusa after a change |
| Furgonetka refuses the sign-in | The return address in the OAuth application has to be the same as on the settings page, letter for letter. Sandbox keys work only with `environment: "sandbox"` |
| Furgonetka is not among the providers of a shipping option | Connect it to the location in **Locations & Shipping** |
| A calculated option can't be chosen | Furgonetka has no price for this address or parcel, or the currency has no rate in `pricing.exchangeRates` |
| The picker doesn't load points | Add the storefront to `STORE_CORS` and check the publishable key |
| The map opens without points | The domain is not on the list of the map client |
| "This shipment was made in another environment" | It was prepared in demo mode, in the sandbox or for another company. Press **Change** and save it: a new one is made in the connected account |
| "Another action on this shipment is not finished yet" | Somebody else, or the job, is working on it. Try again in a minute |
| The order page asks for an e-mail or phone | Fill in `sender` and the address of the location |

## Good to know

- Carriers collect cash only for insured parcels, so with cash on delivery the insurance is raised to at least that amount. It is in the price you confirm.
- The price is read again right before the purchase and has to be the one you confirmed. Furgonetka's order command has no price limit of its own, so a draft changed in its panel in that very second can't be caught.
- After a lost answer the shipment stays "Being ordered" until Furgonetka tells what happened, for up to 5 minutes when it knows nothing. Nobody can change or cancel it in the meantime.
- Furgonetka charges your account balance, or as your agreement with it says. The plugin never sees payment data.
- Before the account is connected, calculated prices come from Furgonetka's public price list.
- Return labels are not created.
- With more than one instance of Medusa, use a locking module that is shared between them (Redis or Postgres).

## License

MIT. Not an official Furgonetka product; the names of carriers belong to their owners.
