import { cancelByFulfillment, cancelShipment, checkShipment, orderShipment, settleOrder } from "../shipments"
import { fakeApi, fakeShop } from "./helpers"

jest.mock("node:timers/promises", () => ({ setTimeout: jest.fn(async () => undefined) }))
afterEach(() => jest.restoreAllMocks())

const waiting = { body: { package_id: 77, state: "waiting", pricing: { price_gross: 15, price_net: 12.2 } } }
const ordered = { body: { package_id: 77, state: "ordered", parcels: [{ package_no: "A1", state: "sent", tracking_url: "https://t/A1" }] } }
const success = { body: { status: "successful", successfully_ordered_packages: [77] } }

describe("ordering", () => {
  it("buys the label and keeps its number", async () => {
    const api = fakeApi({
      "GET /packages/77": [waiting, ordered],
      "PUT /order-commands/*": {},
      "GET /order-commands/*": [{ body: { status: "pending" } }, success],
    })
    const shop = fakeShop(api, {})
    const result = await orderShipment(shop.core, shop.current(), 15)
    expect(result).toMatchObject({ status: "ordered", tracking: [{ number: "A1", url: "https://t/A1" }] })
    expect(api.sent("PUT", "/order-commands/")).toHaveLength(1)
  })

  it("stops when the price has changed and shows the new one", async () => {
    const api = fakeApi({ "GET /packages/77": { body: { ...waiting.body, pricing: { price_gross: 19, price_net: 15 } } } })
    const shop = fakeShop(api, {})
    await expect(orderShipment(shop.core, shop.current(), 15)).rejects.toThrow(/now 19 PLN/)
    expect(shop.current()).toMatchObject({ status: "draft", price_gross: 19 })
    expect(api.sent("PUT", "/order-commands/")).toHaveLength(0)
  })

  it("never buys twice when the answer is lost", async () => {
    const api = fakeApi({
      "GET /packages/77": [waiting, ordered],
      "PUT /order-commands/*": new Error("timeout"),
      "GET /order-commands/*": success,
    })
    const shop = fakeShop(api, {})
    const lost = await orderShipment(shop.core, shop.current(), 15)
    expect(lost.status).toBe("ordering")
    await expect(orderShipment(shop.core, shop.current(), 15)).rejects.toThrow(/Only a prepared shipment/)

    expect((await settleOrder(shop.core, shop.current())).status).toBe("ordered")
    expect(api.sent("PUT", "/order-commands/")).toHaveLength(1)
    expect(api.sent("GET", "/order-commands/")[0].path).toContain(lost.order_uuid)
  })

  it("uses the same number again when the order never arrived", async () => {
    const api = fakeApi({
      "GET /packages/77": [waiting, waiting, waiting, ordered],
      "PUT /order-commands/*": [new Error("timeout"), {}],
      "GET /order-commands/*": [{ status: 404 }, { status: 404 }, success],
    })
    const shop = fakeShop(api, {})
    await orderShipment(shop.core, shop.current(), 15)
    // It may still be on its way, so nobody can change or cancel the shipment yet.
    expect((await settleOrder(shop.core, shop.current())).status).toBe("ordering")
    await expect(cancelShipment(shop.core, shop.current())).rejects.toThrow(/being ordered/)
    await shop.store.move("fgship_1", ["ordering"], { order_sent_at: new Date(Date.now() - 6 * 60_000) })
    expect((await settleOrder(shop.core, shop.current())).status).toBe("draft")
    await orderShipment(shop.core, shop.current(), 15)
    const [first, second] = api.sent("PUT", "/order-commands/")
    expect(second.path).toBe(first.path)
  })

  it("takes over a draft that was ordered in the Furgonetka panel", async () => {
    const api = fakeApi({ "GET /packages/77": ordered })
    const shop = fakeShop(api, {})
    expect(await orderShipment(shop.core, shop.current(), 15)).toMatchObject({ status: "ordered", tracking: [{ number: "A1" }] })
    expect(api.sent("PUT", "/order-commands/")).toHaveLength(0)
  })

  it("takes over a label when only its command is not known", async () => {
    const api = fakeApi({ "GET /packages/77": ordered, "GET /order-commands/*": { status: 404 } })
    const shop = fakeShop(api, { status: "ordering", order_uuid: "u", order_sent_at: new Date(0) })
    expect(await settleOrder(shop.core, shop.current())).toMatchObject({ status: "ordered", tracking: [{ number: "A1" }] })
  })

  it("buys nothing when Furgonetka gives no price", async () => {
    const api = fakeApi({ "GET /packages/77": { body: { package_id: 77, state: "waiting", pricing: { price_gross: null } } } })
    const shop = fakeShop(api, {})
    await expect(orderShipment(shop.core, shop.current(), 15)).rejects.toThrow(/no price/)
    expect(api.sent("PUT", "/order-commands/")).toHaveLength(0)
    expect(shop.current().status).toBe("draft")
  })

  it("asks to save a shipment again when it was deleted in the panel", async () => {
    const shop = fakeShop(fakeApi({ "GET /packages/77": { status: 404 } }), {})
    await expect(orderShipment(shop.core, shop.current(), 15)).rejects.toThrow(/deleted in the Furgonetka panel/)
    expect(shop.current()).toMatchObject({ status: "problem", package_id: null })
  })

  it("doesn't touch a shipment of another environment or account", async () => {
    const api = fakeApi({})
    for (const [other, reason] of [[{ environment: "demo" }, /another environment/], [{ company_id: "c2" }, /another Furgonetka account/]] as const) {
      const shop = fakeShop(api, other)
      await expect(orderShipment(shop.core, shop.current(), 15)).rejects.toThrow(reason)
      await expect(checkShipment(shop.core, { ...shop.current(), status: "ordered" })).rejects.toThrow(reason)
    }
    expect(api.calls).toHaveLength(0)
  })

  it("goes back to a draft when Furgonetka refuses", async () => {
    const api = fakeApi({ "GET /packages/77": waiting, "PUT /order-commands/*": { status: 409, body: { message: "Accept the terms" } } })
    const shop = fakeShop(api, {})
    await expect(orderShipment(shop.core, shop.current(), 15)).rejects.toMatchObject({ code: "terms_required" })
    expect(shop.current()).toMatchObject({ status: "draft", order_uuid: null, error: "Accept the terms" })
  })

  it("keeps the reason when the carrier fails later", async () => {
    const api = fakeApi({ "GET /order-commands/*": { body: { status: "error", errors: [{ message: "No funds" }] } } })
    const shop = fakeShop(api, { status: "ordering", order_uuid: "u" })
    expect(await settleOrder(shop.core, shop.current())).toMatchObject({ status: "draft", error: "No funds" })
  })
})

describe("canceling", () => {
  it("removes a draft", async () => {
    const api = fakeApi({ "GET /packages/77": waiting, "DELETE /packages/77": { status: 204 } })
    const shop = fakeShop(api, {})
    expect((await cancelShipment(shop.core, shop.current())).status).toBe("canceled")
    expect(api.sent("DELETE", "/packages/77")).toHaveLength(1)
  })

  const agreed = {
    "PUT /cancel-command/*": {},
    "GET /cancel-command/*": { body: { status: "successful", cancel_command_details: [{ package_id: 77, cancel_success: true }] } },
  }

  it("cancels the label when a draft was paid for in the panel", async () => {
    const api = fakeApi({ "GET /packages/77": ordered, ...agreed })
    const shop = fakeShop(api, {})
    expect((await cancelShipment(shop.core, shop.current())).status).toBe("canceled")
    expect(api.sent("PUT", "/cancel-command/")).toHaveLength(1)
  })

  it("keeps a draft that Furgonetka did not delete", async () => {
    const shop = fakeShop(fakeApi({ "GET /packages/77": waiting, "DELETE /packages/77": { status: 500 } }), {})
    await expect(cancelShipment(shop.core, shop.current())).rejects.toMatchObject({ code: "unknown_outcome" })
    expect(shop.current().status).toBe("draft")
  })

  it("lets Medusa cancel a free draft while Furgonetka is down, and finishes later", async () => {
    const shop = fakeShop(fakeApi({ "GET /packages/77": [{ status: 500 }, ordered], ...agreed }), {})
    await cancelByFulfillment(shop.core, "ful_1")
    expect(shop.current()).toMatchObject({ status: "draft", cancel_requested_at: expect.any(Date) })
    // In the meantime somebody has bought it in the panel.
    expect((await checkShipment(shop.core, shop.current())).status).toBe("canceled")
  })

  it("shows why a label of a canceled fulfillment is still valid", async () => {
    const api = fakeApi({ "GET /packages/77": ordered, "PUT /cancel-command/*": {}, "GET /cancel-command/*": { body: { status: "error" } } })
    const shop = fakeShop(api, { status: "ordered", cancel_requested_at: new Date() })
    await expect(checkShipment(shop.core, shop.current())).rejects.toThrow(/refused/)
    expect(shop.current()).toMatchObject({ status: "ordered", error: expect.stringMatching(/refused/) })
  })

  it("forgets a draft and a test label of another environment, but not a real one", async () => {
    const drop = (row: object) => {
      const shop = fakeShop(fakeApi({}), row)
      return cancelShipment(shop.core, shop.current())
    }
    expect((await drop({ environment: "production" })).status).toBe("canceled")
    expect((await drop({ environment: "demo", status: "ordered" })).status).toBe("canceled")
    await expect(drop({ environment: "production", status: "ordered" })).rejects.toThrow(/Cancel the label in the Furgonetka panel/)
  })

  it("waits for the carrier to agree", async () => {
    const api = fakeApi({
      "PUT /cancel-command/*": {},
      "GET /cancel-command/*": [
        { body: { status: "pending" } },
        { body: { status: "successful", cancel_command_details: [{ package_id: 77, cancel_success: true }] } },
      ],
    })
    const shop = fakeShop(api, { status: "ordered" })
    expect((await cancelShipment(shop.core, shop.current())).status).toBe("canceled")
  })

  it("stays ordered when the carrier refuses", async () => {
    const api = fakeApi({ "PUT /cancel-command/*": {}, "GET /cancel-command/*": { body: { status: "error" } } })
    const shop = fakeShop(api, { status: "ordered" })
    await expect(cancelShipment(shop.core, shop.current())).rejects.toThrow(/refused/)
    expect(shop.current()).toMatchObject({ status: "ordered", cancel_uuid: null })
  })

  it("takes a refusal for done when the label was canceled in the panel", async () => {
    const api = fakeApi({
      "PUT /cancel-command/*": {},
      "GET /cancel-command/*": { body: { status: "error" } },
      "GET /packages/77": { body: { package_id: 77, state: "cancelled", parcels: [] } },
    })
    const shop = fakeShop(api, { status: "ordered" })
    expect((await cancelShipment(shop.core, shop.current())).status).toBe("canceled")
  })

  it("refuses once the parcel is on its way or being ordered", async () => {
    const shop = fakeShop(fakeApi({}), { status: "in_transit" })
    await expect(cancelShipment(shop.core, shop.current())).rejects.toThrow(/already has this parcel/)
    await expect(cancelShipment(shop.core, { ...shop.current(), status: "ordering" })).rejects.toThrow(/being ordered/)
  })
})
