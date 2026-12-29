import { model } from "@medusajs/framework/utils"

/** The connected account. The ID is the environment, so sandbox and production don't mix. Tokens are encrypted. */
export const FurgonetkaConnection = model.define("furgonetka_connection", {
  id: model.text().primaryKey(),
  access_token: model.text().nullable(),
  refresh_token: model.text().nullable(),
  expires_at: model.dateTime().nullable(),
  company_id: model.text().nullable(),
  company_name: model.text().nullable(),
  connected_at: model.dateTime().nullable(),
  state_hash: model.text().nullable(),
  state_expires_at: model.dateTime().nullable(),
})
