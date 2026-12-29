# Medusa plugins

| | |
| --- | --- |
| [medusa-plugin-furgonetka](./medusa-plugin-furgonetka) | Shipping with Furgonetka.pl: InPost, DPD, DHL, ORLEN Paczka and other carriers from one account |
| [medusa-plugin-amazon-ses](./medusa-plugin-amazon-ses) | Newsletter and e-mails through Amazon SES |

```bash
npm install
npm run typecheck
npm test
npm run build
```

Some tests need Postgres and are skipped without it. To run them, set `TEST_DATABASE_URL` to any database; they work in a schema of their own and remove it.

Each plugin covers the server and the admin. Its `storefront` folder holds React components to copy into a shop, because Medusa plugins don't reach the storefront.

To publish one, once `npm login` is done: raise its version (`npm version minor`), describe the change in `CHANGELOG.md` and run `npm publish` in its folder. Types, tests and the build run by themselves before it. Medusa finds plugins on npm by their keywords, so keep these.

To try a plugin in a shop, run `npm pack` in its folder and install the `.tgz` file there.
