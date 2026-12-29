import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { newsletterOf } from "../../../../../utils"

/** Lets a bounced or complained address sign up again. Until it does, nobody writes to it. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  if (!(await newsletterOf(req).subscribers.unblock(req.params.id))) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "This address is not blocked")
  }
  res.json({ id: req.params.id, status: "unsubscribed" })
}
