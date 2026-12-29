declare const __BACKEND_URL__: string | undefined

const base = (typeof __BACKEND_URL__ === "string" ? __BACKEND_URL__ : "").replace(/\/$/, "")

async function request(path: string, method: string, body?: unknown): Promise<Response> {
  const response = await fetch(`${base}/admin/furgonetka${path}`, {
    method,
    credentials: "include",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const { message } = await response.json().catch(() => ({ message: "" }))
    throw new Error(message || `The request failed (${response.status})`)
  }
  return response
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  return (await request(path, method, body)).json()
}

/** The window opens before the request, or the browser would block it as a pop-up. */
export async function openLabel(id: string): Promise<void> {
  const view = window.open("", "_blank")
  try {
    const url = URL.createObjectURL(await (await request(`/shipments/${id}/label`, "GET")).blob())
    if (view) {
      view.location.href = url
    } else {
      window.location.href = url
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch (error) {
    view?.close()
    throw error
  }
}

export type Parcel = { weight: number; length: number; width: number; height: number; value?: number }
export type Shipment = {
  id: string
  fulfillment_id: string
  status: "problem" | "draft" | "ordering" | "ordered" | "in_transit" | "delivered" | "returned" | "canceled"
  service: string
  service_id: number | null
  delivery: "address" | "point"
  point_id: string | null
  parcels: Parcel[]
  estimated: boolean
  contents: string | null
  cod_amount: number | null
  price_gross: number | null
  price_net: number | null
  price_info: string | null
  tracking: { number: string; url: string | null; description: string | null }[] | null
  error: string | null
  issues: { path: string; message: string }[] | null
  /** Being prepared, ordered or checked at this moment. */
  busy?: boolean
}
export type Choice = {
  id: string
  name: string
  service: string
  delivery: "address" | "point"
  service_id: number | null
}
export type OrderState = {
  enabled: boolean
  connected: boolean
  cod: boolean
  fulfillments: { id: string; shipped: boolean; canceled: boolean; ours: boolean }[]
  shipments: Shipment[]
  choices: Choice[]
  carriers: Record<string, string>
}
export type Status = {
  enabled: boolean
  problem: string | null
  demo: boolean
  environment: "production" | "sandbox"
  redirect_uri: string
  connected: boolean
  company: string | null
  connected_at: string | null
  services: { id: number; name: string; carrier: string; own_contract: boolean }[]
  sender: { name?: string; company?: string; email?: string; phone?: string }
  missing_sender: ("email" | "phone")[]
  prepare: boolean
  auto_order: boolean
  auto_order_limit: number
  mark_shipped: "collected" | "ordered" | "never"
  map: boolean
}
