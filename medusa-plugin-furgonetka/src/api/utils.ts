import type { MedusaRequest } from "@medusajs/framework/http"
import { FURGONETKA_MODULE } from "../modules/furgonetka"
import type FurgonetkaModuleService from "../modules/furgonetka/service"

export const furgonetka = (req: MedusaRequest) => req.scope.resolve<FurgonetkaModuleService>(FURGONETKA_MODULE)
