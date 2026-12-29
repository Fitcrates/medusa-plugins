import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { findPoints } from "../../../points"

/** Pickup points near a place, nearest first. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const points = await findPoints(req)
  res.set("Cache-Control", "public, max-age=600")
  res.json({ points })
}
