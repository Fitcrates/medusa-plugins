import type { MedusaRequest } from "@medusajs/framework/http"
import { toMedusaError } from "../lib/errors"
import { furgonetka } from "./utils"
import type { FindPoints } from "./validators"

export async function findPoints(req: MedusaRequest) {
  const { service, q, lat, lng, cod, limit } = req.validatedQuery as FindPoints
  try {
    return await furgonetka(req).core.points({
      services: service.split(","),
      search: q,
      latitude: lat,
      longitude: lng,
      cod,
      limit,
    })
  } catch (error) {
    throw toMedusaError(error)
  }
}
