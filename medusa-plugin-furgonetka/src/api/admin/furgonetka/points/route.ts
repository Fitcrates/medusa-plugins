import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { findPoints } from "../../../points"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ points: await findPoints(req) })
}
