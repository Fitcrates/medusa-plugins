import { authenticate, defineMiddlewares, validateAndTransformBody, validateAndTransformQuery } from "@medusajs/framework/http"
import * as schemas from "./validators"

const post = (matcher: string, schema: Parameters<typeof validateAndTransformBody>[0], sizeLimit?: string) => ({
  matcher,
  methods: ["POST" as const],
  middlewares: [validateAndTransformBody(schema)],
  ...(sizeLimit ? { bodyParser: { sizeLimit } } : {}),
})

export default defineMiddlewares({
  routes: [
    {
      matcher: "/store/newsletter",
      methods: ["POST"],
      middlewares: [
        authenticate("customer", ["session", "bearer"], { allowUnauthenticated: true }),
        validateAndTransformBody(schemas.Subscribe),
      ],
    },
    post("/store/newsletter/confirm", schemas.Token),
    post("/store/newsletter/unsubscribe", schemas.Token),
    { matcher: "/store/customers/me/newsletter", middlewares: [authenticate("customer", ["session", "bearer"])] },
    post("/store/customers/me/newsletter", schemas.SubscribeMe),

    {
      matcher: "/admin/newsletter/campaigns",
      methods: ["GET"],
      middlewares: [validateAndTransformQuery(schemas.ListCampaigns, {})],
    },
    post("/admin/newsletter/campaigns", schemas.SaveCampaign, "1mb"),
    post("/admin/newsletter/campaigns/:id", schemas.SaveCampaign, "1mb"),
    post("/admin/newsletter/campaigns/:id/schedule", schemas.Schedule),
    post("/admin/newsletter/preview", schemas.Preview, "1mb"),
    post("/admin/newsletter/send-test", schemas.SendTest, "1mb"),
    {
      matcher: "/admin/newsletter/subscribers",
      methods: ["GET"],
      middlewares: [validateAndTransformQuery(schemas.ListSubscribers, {})],
    },
    post("/admin/newsletter/subscribers", schemas.AddSubscriber),
    post("/admin/newsletter/subscribers/import", schemas.ImportSubscribers, "2mb"),
    { matcher: "/hooks/amazon-ses/sns", methods: ["POST"], bodyParser: { sizeLimit: "512kb" } },
  ],
})
