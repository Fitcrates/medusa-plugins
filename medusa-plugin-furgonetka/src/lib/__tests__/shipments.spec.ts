import { cancelShipment, orderShipment, settleOrder } from "../shipments"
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
    const { core } = fakeShop(api, {})
    const result = await orderShipment(core, "fgship_1", 15)
    expect(result).toMatchObject({ status: "ordered", tracking: [{ number: "A1", url: "https://t/A1" }] })
    expect(api.sent("PUT", "/order-commands/")).toHaveLength(1)
  })

  it("stops when the price has changed and shows the new one", async () => {
    const api = fakeApi({ "GET /packages/77": { body: { ...waiting.body, pricing: { price_gross: 19, price_net: 15 } } } })
    const shop = fakeShop(api, {})
    await expect(orderShipment(shop.core, "fgship_1", 15)).rejects.toThrow(/now 19 PLN/)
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
    const lost = await orderShipment(shop.core, "fgship_1", 15)
    expect(lost.status).toBe("ordering")
    await expect(orderShipment(shop.core, "fgship_1", 15)).rejects.toThrow(/Only a prepared shipment/)

    expect((await settleOrder(shop.core, shop.current())).status).toBe("ordered")
    expect(api.sent("PUT", "/order-commands/")).toHaveLength(1)
    expect(api.sent("GET", "/order-commands/")[0].path).toContain(lost.order_uuid)
  })

  it("uses the same number again when the order never arrived", async () => {
    const api = fakeApi({
      "GET /packages/77": [waiting, waiting, ordered],
      "PUT /order-commands/*": [new Error("timeout"), {}],
      "GET /order-commands/*": [{ status: 404 }, success],
    })
    const shop = fakeShop(api, {})
    await orderShipment(shop.core, "fgship_1", 15)
    expect((await settleOrder(shop.core, shop.current())).status).toBe("draft")
    await orderShipment(shop.core, "fgship_1", 15)
    const [first, second] = api.sent("PUT", "/order-commands/")
    expect(second.path).toBe(first.path)
  })

  it("takes over a draft that was ordered in the Furgonetka panel", async () => {
    const api = fakeApi({ "GET /packages/77": ordered })
    const { core } = fakeShop(api, {})
    expect(await orderShipment(core, "fgship_1", 15)).toMatchObject({ status: "ordered", tracking: [{ number: "A1" }] })
    expect(api.sent("PUT", "/order-commands/")).toHaveLength(0)
  })

  it("goes back to a draft when Furgonetka refuses", async () => {
    const api = fakeApi({ "GET /packages/77": waiting, "PUT /order-commands/*": { status: 409, body: { message: "Accept the terms" } } })
    const shop = fakeShop(api, {})
    await expect(orderShipment(shop.core, "fgship_1", 15)).rejects.toMatchObject({ code: "terms_required" })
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
    const api = fakeApi({ "DELETE /packages/77": { status: 204 } })
    const shop = fakeShop(api, {})
    expect((await cancelShipment(shop.core, shop.current())).status).toBe("canceled")
    expect(api.calls).toHaveLength(1)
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

  it("refuses once the parcel is on its way or being ordered", async () => {
    const shop = fakeShop(fakeApi({}), { status: "in_transit" })
    await expect(cancelShipment(shop.core, shop.current())).rejects.toThrow(/already has this parcel/)
    await expect(cancelShipment(shop.core, { ...shop.current(), status: "ordering" })).rejects.toThrow(/being ordered/)
  })
})
