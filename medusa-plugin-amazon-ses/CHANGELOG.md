# Changelog

## 0.1.1

- `query.graph` can read `ses_newsletter_subscriber`, `ses_newsletter_campaign` and `ses_newsletter_delivery`. The generated methods of the module's service got the matching names, so `listNewsletterSubscribers` is now `listSesNewsletterSubscribers`
- The README has the right path of the storefront files for projects from create-medusa-app

## 0.1.0

First release.

- Notification provider for Amazon SES with templates, attachments and custom headers
- Newsletter with double opt-in, proof of consent, one-click unsubscribing (RFC 8058) and built-in pages for both links
- Campaigns written in the admin: live preview, test e-mail, scheduling, pausing, results
- Sending at the pace of your SES account, resumed after a restart, never twice to the same person
- Confirmations that could not go out wait and are sent later
- Bounced and complained addresses stay blocked until a person in the admin allows them again
- A part of the daily limit is left for the shop's other e-mails
- Bounces, complaints, opens and clicks through Amazon SNS
- Sign-up form and pages for both links, ready for a React or Next.js storefront
- Import and export of subscribers
- Admin in English and Polish, e-mails in English, Polish and Norwegian, with room for other languages
