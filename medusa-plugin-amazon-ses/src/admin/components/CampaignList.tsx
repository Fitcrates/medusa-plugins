import { Button, StatusBadge, Table, Text } from "@medusajs/ui"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Link, useNavigate } from "react-router-dom"
import { api, CAMPAIGN_COLORS, type Campaign } from "../lib/api"
import { Pages } from "./Pages"

const LIMIT = 20

export function CampaignList() {
  const { t, i18n } = useTranslation("sesNewsletter")
  const navigate = useNavigate()
  const [offset, setOffset] = useState(0)
  const { data } = useQuery({
    queryKey: ["ses-newsletter", "campaigns", offset],
    queryFn: () => api<{ campaigns: Campaign[]; count: number }>(`/campaigns?limit=${LIMIT}&offset=${offset}`),
    placeholderData: keepPreviousData,
    refetchInterval: ({ state }) =>
      state.data?.campaigns.some((entry) => ["scheduled", "sending"].includes(entry.status)) ? 5000 : false,
  })
  const date = (value: string) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))
  const share = (part: number, whole: number) =>
    whole ? new Intl.NumberFormat(i18n.language, { style: "percent", maximumFractionDigits: 1 }).format(part / whole) : "–"

  if (data && !data.count) {
    return (
      <div className="flex flex-col items-center gap-y-3 px-6 py-16 text-center">
        <Text weight="plus">{t("campaigns.empty")}</Text>
        <Text size="small" className="text-ui-fg-subtle">
          {t("campaigns.emptyText")}
        </Text>
        <Button size="small" variant="secondary" asChild>
          <Link to="/newsletter/campaigns/new">{t("campaigns.new")}</Link>
        </Button>
      </div>
    )
  }
  return (
    <>
      <div className="overflow-x-auto">
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t("campaigns.subject")}</Table.HeaderCell>
              <Table.HeaderCell>{t("campaigns.status")}</Table.HeaderCell>
              <Table.HeaderCell>{t("campaigns.date")}</Table.HeaderCell>
              <Table.HeaderCell className="text-right">{t("campaigns.sent")}</Table.HeaderCell>
              <Table.HeaderCell className="text-right">{t("campaigns.opened")}</Table.HeaderCell>
              <Table.HeaderCell className="text-right">{t("campaigns.clicked")}</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {data?.campaigns.map((campaign) => (
              <Table.Row
                key={campaign.id}
                className="cursor-pointer"
                onClick={() => navigate(`/newsletter/campaigns/${campaign.id}`)}
              >
                <Table.Cell className="max-w-[320px] truncate">
                  <Link to={`/newsletter/campaigns/${campaign.id}`} className="text-ui-fg-base">
                    {campaign.subject || t("campaigns.untitled")}
                  </Link>
                </Table.Cell>
                <Table.Cell>
                  <StatusBadge color={CAMPAIGN_COLORS[campaign.status]}>{t(`status.${campaign.status}`)}</StatusBadge>
                </Table.Cell>
                <Table.Cell className="whitespace-nowrap">
                  {date(campaign.finished_at ?? campaign.started_at ?? campaign.scheduled_at ?? campaign.created_at)}
                </Table.Cell>
                <Table.Cell className="text-right tabular-nums">{campaign.stats?.sent ?? "–"}</Table.Cell>
                <Table.Cell className="text-right tabular-nums">
                  {campaign.stats ? share(campaign.stats.opened, campaign.stats.sent) : "–"}
                </Table.Cell>
                <Table.Cell className="text-right tabular-nums">
                  {campaign.stats ? share(campaign.stats.clicked, campaign.stats.sent) : "–"}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      </div>
      <Pages offset={offset} limit={LIMIT} count={data?.count ?? 0} onChange={setOffset} />
    </>
  )
}
