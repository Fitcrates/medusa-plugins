import { FurgonetkaError } from "./errors"

/**
 * Answers instead of Furgonetka in demo mode. Points stay real: their search is public.
 * A shipment this process has not seen counts as ordered, so labels work after a restart.
 */
const services = ["inpost", "dpd", "dhl", "orlen", "poczta", "ups", "gls", "fedex"].map((service, index) => ({
  id: 9000 + index,
  service,
  name: service.toUpperCase(),
  owner: "furgonetka",
}))

const drafts = new Map<string, ReturnType<typeof priceOf>>()
const commands = new Map<string, string>()
let last = Date.now()

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the plugin's own payload
function priceOf(payload: any) {
  const weight = (payload?.parcels ?? []).reduce((sum: number, parcel: { weight?: number }) => sum + (parcel.weight ?? 1), 0)
  const net = Math.round((payload?.receiver?.point ? 11.5 : 14.9) * 100 + weight * 60) / 100
  return { price_net: net, price_gross: Math.round(net * 123) / 100, tax: 23 }
}

const json = (data: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })

function packageOf(id: string) {
  const state = drafts.has(id) ? "waiting" : "ordered"
  return {
    package_id: id,
    state,
    pricing: drafts.get(id),
    parcels: [
      {
        package_no: state === "ordered" ? `DEMO${id}` : null,
        state: state === "ordered" ? "sent" : "waiting",
        state_description: state === "ordered" ? "Demo: etykieta gotowa" : null,
        tracking_url: state === "ordered" ? `https://furgonetka.pl/zlokalizuj/DEMO${id}` : null,
      },
    ],
  }
}

/** The smallest PDF a viewer opens: one empty page with a line of text. */
function demoLabel(id: string): string {
  const text = `BT /F1 14 Tf 20 380 Td (DEMO - nie jest to etykieta) Tj 0 -24 Td (Przesylka ${id}) Tj ET`
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 298 420]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${text.length}>>stream\n${text}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ]
  let pdf = "%PDF-1.4\n"
  const offsets = objects.map((body, index) => {
    const offset = pdf.length
    pdf += `${index + 1} 0 obj${body}endobj\n`
    return offset
  })
  const start = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")
  return `${pdf}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`
}

export const demoFetch: typeof fetch = async (input, init) => {
  const { pathname } = new URL(String(input))
  const method = init?.method ?? "GET"
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : null

  if (pathname === "/points/map") {
    return fetch(input, init)
  }
  if (pathname === "/account/services") {
    return json({ services })
  }
  if (pathname === "/packages/validate") {
    return json(null, 204)
  }
  if (pathname === "/packages/calculate-price") {
    const [id] = body.services.service_id ?? []
    return json({
      services_prices: [{ service_id: id ?? null, available: true, pricing: priceOf(body.package) }],
    })
  }
  if (pathname === "/packages" && method === "POST") {
    const id = String(++last)
    drafts.set(id, priceOf(body))
    return json(packageOf(id))
  }

  const [, command, uuid] = pathname.match(/^\/(order|cancel)-commands?\/(.+)$/) ?? []
  if (command) {
    if (method === "PUT") {
      const { id } = body.packages[0]
      commands.set(uuid, id)
      drafts.delete(id)
      return json({ uuid })
    }
    const id = commands.get(uuid)
    return json({
      status: "successful",
      successfully_ordered_packages: [id],
      cancel_command_details: [{ package_id: id, cancel_success: true }],
    })
  }

  const [, id, part] = pathname.match(/^\/packages\/([^/]+)(?:\/(\w+))?$/) ?? []
  if (id && part === "label") {
    return new Response(demoLabel(id), { headers: { "Content-Type": "application/pdf" } })
  }
  if (id && method === "DELETE") {
    return json(null, 204)
  }
  if (id) {
    if (body) {
      drafts.set(id, priceOf(body))
    }
    return json(packageOf(id))
  }
  throw new FurgonetkaError("not_found", `Demo mode has no answer for ${method} ${pathname}`)
}
