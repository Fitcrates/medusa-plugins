import { Text } from "@medusajs/ui"
import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { useParams } from "react-router-dom"
import { CampaignEditor } from "../../../../components/CampaignEditor"
import { CampaignReport } from "../../../../components/CampaignReport"
import { Problems, useStatus } from "../../../../components/Problems"
import { api, type Campaign } from "../../../../lib/api"

const CampaignPage = () => {
  const { id = "" } = useParams()
  const fresh = id === "new"
  const { data: status } = useStatus()
  const { data, error } = useQuery({
    queryKey: ["ses-newsletter", "campaign", id],
    queryFn: () => api<{ campaign: Campaign }>(`/campaigns/${id}`),
    enabled: !fresh,
    refetchInterval: ({ state }) =>
      ["scheduled", "sending"].includes(state.data?.campaign.status ?? "") ? 3000 : false,
  })
  const campaign = fresh ? null : data?.campaign

  if (error) {
    return <Text className="text-ui-fg-error">{error.message}</Text>
  }
  if (!status || campaign === undefined) {
    return null
  }
  return (
    <div className="flex flex-col gap-y-3">
      <Problems status={status} />
      {status.enabled &&
        (campaign && campaign.status !== "draft" ? (
          <CampaignReport campaign={campaign} />
        ) : (
          <CampaignEditor key={campaign?.id ?? "new"} campaign={campaign} status={status} />
        ))}
    </div>
  )
}

const Crumb = () => {
  const { t } = useTranslation("sesNewsletter")
  return t("tabs.campaigns")
}

export const handle = { breadcrumb: () => <Crumb /> }

export default CampaignPage
