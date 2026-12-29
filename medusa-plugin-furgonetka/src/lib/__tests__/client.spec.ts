import type { PackagePayload } from "../payload"
import { fakeApi, fakeClient } from "./helpers"

const payload = { parcels: [] } as unknown as PackagePayload

describe("client", () => {
  it("renews a refused token once and repeats the request", async () => {
    const api = fakeApi({ "GET /account/services": [{ status: 401 }, { body: { services: [{ id: 1, service: "dpd" }] } }] })
    const token = jest.fn(async (renew?: boolean) => (renew ? "new" : "old"))
    expect(await fakeClient(api, token).services()).toEqual([{ id: 1, service: "dpd", name: "dpd", owner: "furgonetka" }])
    expect(api.calls.map((call) => call.headers.Authorization)).toEqual(["Bearer old", "Bearer new"])
  })

  it("asks for a price without an account through the public list", async () => {
    const api = fakeApi({
      "POST /packages/calculate-price": { body: { services_prices: [{ available: true, pricing: { price_gross: 23.67, price_net: 19.24 } }] } },
    })
    expect(await fakeClient(api).price(payload, { id: null, code: "dpd" })).toEqual({ gross: 23.67, net: 19.24, info: null })
    expect(api.calls[0].headers.Authorization).toBeUndefined()
    expect(api.calls[0].body.services).toEqual({ service: ["dpd"] })
  })

  it("says why a carrier refuses a parcel", async () => {
    const api = fakeApi({
      "POST /packages/calculate-price": {
        body: { services_prices: [{ service_id: 5, available: false, errors: [{ path: "/parcels/0/weight", message: "Too heavy" }] }] },
      },
    })
    await expect(fakeClient(api).price(payload, { id: 5, code: "dpd" })).rejects.toMatchObject({
      code: "rejected",
      issues: [{ path: "parcels.0.weight", message: "Too heavy" }],
    })
  })

  it("turns validation errors into a list", async () => {
    const api = fakeApi({
      "POST /packages/validate": [
        { status: 400, body: { errors: [{ path: "package[receiver][postcode]", message: "Wrong postcode", code: "x" }] } },
        { status: 204 },
      ],
    })
    const client = fakeClient(api)
    expect(await client.validate(payload)).toEqual([{ path: "receiver.postcode", message: "Wrong postcode", code: "x" }])
    expect(await client.validate(payload)).toEqual([])
  })

  it("waits while Furgonetka is still asking the carrier", async () => {
    const checking = { status: 400, body: { errors: [{ path: "package.pickup.postcode", message: "Checking", code: "apiCall" }] } }
    const api = fakeApi({ "POST /packages/validate": [checking, { status: 204 }] })
    expect(await fakeClient(api).validate(payload)).toEqual([])
    expect(api.calls).toHaveLength(2)
  })

  it("tells an unknown outcome from a refusal", async () => {
    const outcome = (answer: Parameters<typeof fakeApi>[0][string]) =>
      fakeClient(fakeApi({ "PUT /order-commands/*": answer })).order("u", "1", "a6").catch((error) => error.code)
    expect(await outcome(new Error("socket hang up"))).toBe("unknown_outcome")
    expect(await outcome({ status: 502 })).toBe("unknown_outcome")
    expect(await outcome({ status: 409 })).toBe("terms_required")
    expect(await outcome({ status: 400 })).toBe("rejected")
    expect(await outcome({ status: 429 })).toBe("rate_limited")
  })

  it("keeps the sign-in's secrets out of errors", async () => {
    const api = fakeApi({ "POST /oauth/token": { status: 400, body: { error: "invalid_grant", refresh_token: "secret-token" } } })
    const error = await fakeClient(api).refreshTokens("secret-token").catch((failure) => failure)
    expect(error.code).toBe("not_connected")
    expect(JSON.stringify(error) + error.message).not.toContain("secret-token")
  })

  it("gives a label only when it is a PDF", async () => {
    const api = fakeApi({
      "GET /packages/7/label": [{ status: 204 }, { body: Buffer.from("%PDF-1.4 test") }, { body: { oops: true } }],
    })
    const client = fakeClient(api)
    expect(await client.label("7", "a6")).toBeNull()
    expect((await client.label("7", "a6"))?.toString()).toBe("%PDF-1.4 test")
    await expect(client.label("7", "a6")).rejects.toMatchObject({ code: "unknown_outcome" })
  })
})
