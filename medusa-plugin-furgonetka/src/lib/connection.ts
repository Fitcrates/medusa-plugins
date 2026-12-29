import { randomBytes } from "node:crypto"
import type { Knex } from "@medusajs/framework/mikro-orm/knex"
import type { FurgonetkaClient, Tokens } from "./client"
import { FurgonetkaError } from "./errors"
import type { FurgonetkaOptions } from "./options"
import { decrypt, encrypt, sha256 } from "./secrets"

const TABLE = "furgonetka_connection"
const STATE_LIFETIME_MS = 10 * 60_000
/** Tokens last 30 days; a week ahead leaves many chances to renew them. */
const RENEW_BEFORE_MS = 7 * 24 * 3600_000

type Row = {
  id: string
  access_token: string | null
  refresh_token: string | null
  expires_at: Date | null
  company_id: string | null
  company_name: string | null
  connected_at: Date | null
}

export type ConnectionStatus = {
  connected: boolean
  company_id: string | null
  company: string | null
  connected_at: Date | null
}

/**
 * The tokens of the one account, a row per environment. It works on the database directly,
 * because the fulfillment provider lives in another module and can't reach this plugin's service.
 */
export class ConnectionStore {
  /** Spares a query for every request; short, as another instance may renew the tokens. */
  private cached: { token: string; until: number } | null = null

  constructor(
    private readonly db: () => Knex,
    private readonly options: Pick<FurgonetkaOptions, "environment" | "clientSecret">
  ) {}

  private get secret() {
    return this.options.clientSecret ?? ""
  }

  async status(): Promise<ConnectionStatus> {
    const row: Row | undefined = await this.db()(TABLE).where({ id: this.options.environment }).first()
    return {
      connected: Boolean(row?.access_token && decrypt(row.access_token, this.secret)),
      company_id: row?.company_id ?? null,
      company: row?.company_name ?? null,
      connected_at: row?.connected_at ?? null,
    }
  }

  async startSignIn(): Promise<string> {
    const state = randomBytes(32).toString("base64url")
    const fields = { state_hash: sha256(state), state_expires_at: new Date(Date.now() + STATE_LIFETIME_MS) }
    await this.db()(TABLE)
      .insert({ id: this.options.environment, ...fields })
      .onConflict("id")
      .merge({ ...fields, updated_at: new Date() })
    return state
  }

  /** The state works once, so a copied address of the callback does nothing. */
  async claimSignIn(state: string): Promise<boolean> {
    const claimed = await this.db()(TABLE)
      .where({ id: this.options.environment, state_hash: sha256(state) })
      .where("state_expires_at", ">", new Date())
      .update({ state_hash: null, state_expires_at: null, updated_at: new Date() })
    return claimed > 0
  }

  async save(tokens: Tokens, company: { id: string; name: string } | null): Promise<void> {
    await this.db()(TABLE)
      .where({ id: this.options.environment })
      .update({
        ...this.columns(tokens),
        company_id: company?.id ?? null,
        company_name: company?.name ?? null,
        connected_at: new Date(),
      })
    this.cached = null
  }

  async disconnect(): Promise<void> {
    await this.db()(TABLE).where({ id: this.options.environment }).del()
    this.cached = null
  }

  /**
   * A refresh token works once. The row stays locked while it is used, so two requests
   * or two instances never spend the same one.
   */
  async token(client: FurgonetkaClient, renew = false): Promise<string> {
    if (!renew && this.cached && this.cached.until > Date.now()) {
      return this.cached.token
    }
    const refused = renew ? this.cached?.token : undefined

    const { token, failure } = await this.db().transaction(async (trx) => {
      const row: Row | undefined = await trx(TABLE).where({ id: this.options.environment }).forUpdate().first()
      const access = row?.access_token ? decrypt(row.access_token, this.secret) : null
      const refresh = row?.refresh_token ? decrypt(row.refresh_token, this.secret) : null
      if (!row || !access || !refresh) {
        return { failure: new FurgonetkaError("not_connected", "The Furgonetka account is not connected") }
      }
      const lifetime = (row.expires_at?.getTime() ?? 0) - Date.now()
      // Another request has renewed it in the meantime.
      const renewed = renew && refused !== undefined && refused !== access
      if (lifetime > RENEW_BEFORE_MS && (!renew || renewed)) {
        return { token: access }
      }
      try {
        const tokens = await client.refreshTokens(refresh)
        await trx(TABLE).where({ id: row.id }).update(this.columns(tokens))
        return { token: tokens.access_token }
      } catch (error) {
        if (error instanceof FurgonetkaError && error.code === "not_connected") {
          await trx(TABLE).where({ id: row.id }).update({ access_token: null, refresh_token: null, updated_at: new Date() })
        } else if (!renew && lifetime > 60_000) {
          return { token: access }
        }
        return { failure: error as Error }
      }
    })

    // Thrown after the transaction, so the change above is kept.
    if (failure) {
      this.cached = null
      throw failure
    }
    this.cached = { token: token!, until: Date.now() + 60_000 }
    return token!
  }

  private columns(tokens: Tokens) {
    return {
      access_token: encrypt(tokens.access_token, this.secret),
      refresh_token: encrypt(tokens.refresh_token, this.secret),
      expires_at: tokens.expires_at,
      updated_at: new Date(),
    }
  }
}
