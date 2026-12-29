import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { newsletterOf } from "../../../../utils"
import type { ImportSubscribers } from "../../../../validators"

/** People who are on the list already keep their status, so an old file brings nobody back. */
export async function POST(req: MedusaRequest<ImportSubscribers>, res: MedusaResponse) {
  const { rows } = req.validatedBody
  const added = await newsletterOf(req).subscribers.import(rows, "import")
  res.json({ added, skipped: rows.length - added })
}
