import { defineRouteConfig } from "@medusajs/admin-sdk"
import { Envelope } from "@medusajs/icons"
import { Button, Container, Heading, Tabs, Text } from "@medusajs/ui"
import { useTranslation } from "react-i18next"
import { Link, useSearchParams } from "react-router-dom"
import { CampaignList } from "../../components/CampaignList"
import { Problems, useStatus } from "../../components/Problems"
import { Settings } from "../../components/Settings"
import { SubscriberList } from "../../components/SubscriberList"

const TABS = ["campaigns", "subscribers", "settings"] as const

const NewsletterPage = () => {
  const { t } = useTranslation("sesNewsletter")
  const { data: status, error } = useStatus()
  const [params, setParams] = useSearchParams()
  const tab = TABS.find((entry) => entry === params.get("tab")) ?? "campaigns"

  return (
    <div className="flex flex-col gap-y-3">
      {error && <Text className="text-ui-fg-error">{error.message}</Text>}
      {status && <Problems status={status} />}
      {status?.enabled && (
        <Container className="divide-y p-0">
          <div className="flex items-center justify-between px-6 py-4">
            <Heading>{t("title")}</Heading>
            <Button size="small" asChild>
              <Link to="/newsletter/campaigns/new">{t("campaigns.new")}</Link>
            </Button>
          </div>
          <Tabs value={tab} onValueChange={(value) => setParams({ tab: value }, { replace: true })}>
            <Tabs.List className="px-6 py-3">
              {TABS.map((entry) => (
                <Tabs.Trigger key={entry} value={entry}>
                  {t(`tabs.${entry}`)}
                  {entry === "subscribers" && ` (${status.subscribers.subscribed})`}
                </Tabs.Trigger>
              ))}
            </Tabs.List>
            <Tabs.Content value="campaigns" className="border-t">
              <CampaignList />
            </Tabs.Content>
            <Tabs.Content value="subscribers" className="border-t">
              <SubscriberList />
            </Tabs.Content>
            <Tabs.Content value="settings" className="border-t">
              <Settings status={status} />
            </Tabs.Content>
          </Tabs>
        </Container>
      )}
    </div>
  )
}

export const config = defineRouteConfig({ label: "Newsletter", icon: Envelope })

export const handle = { breadcrumb: () => "Newsletter" }

export default NewsletterPage
