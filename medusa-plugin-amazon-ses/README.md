# medusa-plugin-amazon-ses

Newsletter and e-mails for Medusa v2 through [Amazon SES](https://aws.amazon.com/ses/). You write campaigns in the Medusa admin, your list stays in your own database, and Amazon charges about 0.10 USD per 1000 e-mails.

[Polska wersja](./README.pl.md)

- **Newsletter.** Sign-up with a confirmation from the mailbox, proof of consent, unsubscribing with one click.
- **Campaigns.** Editor with a live preview, test e-mail, sending now or later, pausing, and results: delivered, opened, clicked, bounced.
- **Safe for your reputation.** Keeps to the limits of your account, stops when too many addresses bounce, and never writes to people who bounced, complained or unsubscribed.
- **Never twice.** When Amazon's answer is lost, the e-mail is marked as not certain instead of being sent again.
- **Other e-mails too.** A notification provider for order confirmations and anything else you send from code. You can skip it and keep Resend or another provider for those.

Requires Medusa 2.25 and Node 22.22, or newer.

## Install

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
        from: "My shop <news@example.com>",
        configurationSet: process.env.SES_CONFIGURATION_SET,
        topicArn: process.env.SES_TOPIC_ARN,
        backendUrl: process.env.MEDUSA_BACKEND_URL,
        newsletter: {
          brand: {
            name: "My shop",
            url: "https://example.com",
            logoUrl: "https://example.com/logo.png",
            color: "#1d4a4c",
            address: "My shop Ltd, 1 Long Street, London",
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

Then create the tables:

```bash
npx medusa db:migrate
```

Without the keys the plugin stays off and the shop starts as usual. To look around first, set `demo: true`: every e-mail then counts as sent and nothing leaves the server.

## Set up Amazon SES

1. **Verify your domain** in the SES console, in the region you use, and add the DNS records it shows.
2. **Ask for production access.** A new account is in the sandbox and can only write to verified addresses.
3. **Create a key** of an IAM user with this policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["ses:SendEmail", "ses:SendRawEmail", "ses:GetAccount", "ses:GetEmailIdentity"],
      "Resource": "*"
    }
  ]
}
```

On AWS itself you can use a role instead of a key: set `useDefaultCredentials: true`.

4. **Turn on bounces and complaints.** Without them you keep writing to addresses that don't exist, and Amazon may block the account.
   - Create a standard topic in Amazon SNS and put its ARN in `topicArn`. Restart Medusa.
   - In SES create a configuration set with this topic as an event destination. Choose deliveries, bounces, complaints and rejects, and opens and clicks if you want them. Put its name in `configurationSet`.
   - In SNS subscribe the address `https://<your backend>/hooks/amazon-ses/sns` to the topic, with the HTTPS protocol. The plugin confirms it by itself.

The **Settings** tab of the newsletter in the admin shows what is still missing.

A key that may only send (`ses:SendEmail`) works too. The plugin can't read the limits of your account then and sends one e-mail per second, so set `newsletter.ratePerSecond`.

> Opens and clicks are tracked by Amazon with a pixel and rewritten links. In the EU you may need consent for that, so they are off unless you choose them.

## Sign-up form

A Medusa plugin runs on the server and in the admin, so the storefront needs a piece of its own. A ready form for React and Next.js is in the package:

```bash
# in a project from create-medusa-app, in its main folder
cp node_modules/medusa-plugin-amazon-ses/storefront/* apps/storefront/src/components/

# with the server and the storefront apart, in the folder of the server
cp node_modules/medusa-plugin-amazon-ses/storefront/* ../storefront/src/components/
```

```tsx
import { NewsletterForm } from "@/components/Newsletter"
import "@/components/newsletter.css"

<NewsletterForm
  backendUrl={process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL!}
  publishableKey={process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY!}
  locale="en"
  source="footer"
/>
```

The texts are in English, Polish and Norwegian; other words go in `texts`. The sentence with the consent is saved with the address exactly as it was shown. The files are yours, so change them as you like. The address of the storefront has to be in `STORE_CORS`.

A form of your own sends this:

```ts
await sdk.client.fetch("/store/newsletter", {
  method: "POST",
  body: {
    email,
    locale: "en",
    source: "footer",
    consent_text: "I want to get news and offers by e-mail. I can unsubscribe at any time.",
  },
})
```

The answer is always `202 { "accepted": true }`, also for an address that is on the list already, so nobody can check who your subscribers are. The person gets an e-mail with a link that is valid for 3 days. Unconfirmed addresses are deleted after 30 days.

Put your form behind a limit of requests or a captcha if robots find it. As a last resort the plugin sends at most `maxConfirmationsPerHour` confirmations an hour, and one per address in 10 minutes. Those over the limit wait up to a day and go out by themselves, as they do when Amazon can't take them.

Consent belongs to the link that confirms it: while one is in the mailbox, another sign-up with this address changes nothing. An address that bounced or reported spam can't be signed up again until somebody chooses **Allow again** on the list of subscribers.

### Account page

With the token or session of the customer:

| | |
| --- | --- |
| `GET /store/customers/me/newsletter` | `{ "status": "none" }`, or `pending`, `subscribed`, `unsubscribed` … |
| `POST /store/customers/me/newsletter` | Subscribes the address of the account |
| `DELETE /store/customers/me/newsletter` | Unsubscribes it |

### Your own pages

The links in e-mails lead to simple pages on the Medusa server. To use pages of your storefront, set their addresses; `?token=` is added:

```ts
newsletter: {
  confirmUrl: "https://example.com/{locale}/newsletter/confirm",
  unsubscribeUrl: "https://example.com/{locale}/newsletter/unsubscribe",
}
```

`NewsletterLink` from the same file is all such a page needs:

```tsx
// app/en/newsletter/confirm/page.tsx
import { NewsletterLink } from "@/components/Newsletter"

export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = "" } = await searchParams
  return (
    <NewsletterLink
      action="confirm" // or "unsubscribe"
      token={token}
      backendUrl={process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL!}
      publishableKey={process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY!}
      locale="en"
    />
  )
}
```

Without it: show a button, and when it is pressed send `{ "token": "…" }` to `POST /store/newsletter/confirm` or `POST /store/newsletter/unsubscribe`. Don't do it when the page opens: mail programs open links to scan them.

## Campaigns

Open **Newsletter** in the admin. Text campaigns use a little Markdown and your brand from the options:

```md
# Winter is here

New **wool sweaters** are in the shop.

- free delivery
- 30 days to return

![A red sweater](https://example.com/sweater.jpg)

[See the collection](https://example.com/winter)
```

A link alone in its paragraph becomes a button. For a design of your own choose **Own HTML** and put `{{unsubscribe_url}}` where the link should be.

Sending starts within a minute and goes on in the background, at 80% of the speed your account allows. A tenth of the daily limit is left for the other e-mails of the shop. At the limit a campaign waits and goes on by itself.

Campaigns need the public `https` address of Medusa in `backendUrl`, because mail programs call it to unsubscribe people. With another address a campaign can't be sent, only a test.

The import takes any CSV file with addresses. People who are on the list already keep their status, so an old file never brings back someone who has unsubscribed.

## E-mails from code

Add the provider to the notification module:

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
          ...ses, // the same options as the plugin
          templates: {
            "order-placed": ({ order }) => ({
              subject: `Order #${order.display_id}`,
              html: `<p>Thank you for your order.</p>`,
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

Instead of a template you can send `content: { subject, html, text }`. Attachments work as in Medusa's documentation. `provider_data` takes `reply_to`, `headers` and `configuration_set`.

Medusa allows one provider per channel. To keep another one for order e-mails, leave this provider out, or give it a channel of its own, for example `marketing`. The newsletter works without it.

## Options

| Option | Default | |
| --- | --- | --- |
| `region` | | For example `eu-central-1` |
| `accessKeyId`, `secretAccessKey` | | Key of the IAM user |
| `useDefaultCredentials` | `false` | Take the credentials from the machine |
| `from` | | `Name <address>`, verified in SES |
| `replyTo` | | |
| `configurationSet` | | Needed for events |
| `topicArn` | | SNS topic with the events. Without it the webhook is closed |
| `backendUrl` | `http://localhost:9000` | Public address of Medusa. Campaigns need `https` |
| `templates` | | Functions that make e-mails of the provider |
| `demo` | `false` | |
| `timeoutMs` | `15000` | |
| `newsletter.from`, `.replyTo`, `.configurationSet` | as above | When the newsletter should differ from other e-mails |
| `newsletter.brand` | | `name`, `url`, `logoUrl`, `color`, `address` |
| `newsletter.defaultLocale` | `en` | For people without a language |
| `newsletter.messages` | | Texts of more languages, or your own instead of the built-in ones: `{ de: { unsubscribe: "Abmelden", … } }` |
| `newsletter.doubleOptIn` | `true` | |
| `newsletter.confirmationEmail` | | `({ url, locale, email }) => ({ subject, html, text })` |
| `newsletter.confirmUrl`, `.unsubscribeUrl` | | Pages of your storefront |
| `newsletter.maxConfirmationsPerHour` | `300` | |
| `newsletter.ratePerSecond` | 80% of the account's limit | |
| `newsletter.maxBounceRate` | `0.08` | A campaign is paused above it |

The texts are listed in [`messages.ts`](./src/lib/messages.ts).

## Events and workflows

Listen to `ses_newsletter.subscribed` and `ses_newsletter.unsubscribed` (`{ id, email }`), for example to send a welcome code.

```ts
import {
  subscribeToNewsletterWorkflow,
  unsubscribeFromNewsletterWorkflow,
} from "medusa-plugin-amazon-ses/workflows"
```

## When something doesn't work

| What you see | What to do |
| --- | --- |
| The newsletter says the plugin is off | A key is missing or an option is wrong; the message names it. Restart Medusa after a change |
| `Email address is not verified` | Verify the domain in the same region as `region`. In the sandbox the recipient has to be verified too |
| `not authorized to perform ses:SendEmail` | The IAM policy doesn't cover this sender or configuration set |
| Nobody gets the confirmation | Look into the Medusa log and the spam folder. One address gets one confirmation in 10 minutes |
| A campaign is paused | The reason is on its page. Fix it and press the button to go on. The share of bounces is then counted from that moment |
| A campaign can't be sent because of `backendUrl` | Set it to the public `https` address of Medusa |
| Results stay at zero | The SNS subscription is not confirmed, or `configurationSet` has no event destination |
| The form doesn't work from the storefront | Add its address to `STORE_CORS` and check the publishable key |

To test bounces and complaints without harm, write to `bounce@simulator.amazonses.com` and `complaint@simulator.amazonses.com`.

## Personal data

- For each subscriber the plugin keeps the address, language, source, the words of the consent and dates. No IP address.
- Deleting a subscriber removes them for good. Results of campaigns hold no addresses, also in the reasons of failures.
- When a customer with an account is deleted in Medusa, their subscription is deleted too.

If customers can download their data from your shop, add the subscription to it (from version 0.1.1):

```ts
const { data } = await query.graph({
  entity: "ses_newsletter_subscriber",
  fields: ["status", "source", "consent_text", "consented_at", "confirmed_at", "unsubscribed_at"],
  filters: { email: customer.email.toLowerCase() },
})
```

With more than one instance of Medusa, use a locking module that is shared between them (Redis or Postgres).

## License

MIT. Not an official product of Amazon.
