import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { toMedusaError } from "../../../../lib/errors"
import { furgonetka } from "../../../utils"

/** Starts the sign-in: the browser goes to the returned address. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  try {
    res.json({ url: await furgonetka(req).core.signInUrl() })
  } catch (error) {
    throw toMedusaError(error)
  }
}

export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  try {
    await furgonetka(req).core.disconnect()
  } catch (error) {
    throw toMedusaError(error)
  }
  res.json({ connected: false })
}
