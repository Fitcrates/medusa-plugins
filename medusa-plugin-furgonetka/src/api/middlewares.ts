import { defineMiddlewares, validateAndTransformBody, validateAndTransformQuery } from "@medusajs/framework/http"
import { FindPoints, OrderShipment, PrepareShipment } from "./validators"

const points = validateAndTransformQuery(FindPoints, {})

export default defineMiddlewares({
  routes: [
    { matcher: "/store/furgonetka/points", methods: ["GET"], middlewares: [points] },
    { matcher: "/admin/furgonetka/points", methods: ["GET"], middlewares: [points] },
    {
      matcher: "/admin/furgonetka/shipments",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(PrepareShipment)],
    },
    {
      matcher: "/admin/furgonetka/shipments/:id/order",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(OrderShipment)],
    },
  ],
})
