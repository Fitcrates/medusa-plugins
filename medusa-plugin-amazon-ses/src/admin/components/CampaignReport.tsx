import { Button, Container, Heading, StatusBadge, Text, toast, usePrompt } from "@medusajs/ui"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"
import { api, CAMPAIGN_COLORS, type Campaign, type Stats } from "../lib/api"
import { Preview } from "./Preview"

/** A campaign that is waiting, on its way or sent. */
export function CampaignReport({ campaign }: { campaign: Campaign }) {
  const { t, i18n } = useTranslation("sesNewsletter")
  const client = useQueryClient()
  const navigate = useNavigate()
  const prompt = usePrompt()
  const { stats, status } = campaign
  const number = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const percent = (value: number) =>
    new Intl.NumberFormat(i18n.language, { style: "percent", maximumFractionDigits: 1 }).format(value)

  const act = useMutation({
    mutationFn: ({ action, method = "POST" }: { action: string; method?: string }) =>
      api<{ campaign?: Campaign }>(`/campaigns/${campaign.id}${action}`, method),
    onSuccess: ({ campaign: next }, { action, method }) => {
      if (method === "DELETE") {
        navigate("/newsletter", { replace: true })
      } else if (action === "/copy" && next) {
        toast.success(t("editor.copied"))
        navigate(`/newsletter/campaigns/${next.id}`)
      }
      return client.invalidateQueries({ queryKey: ["ses-newsletter"] })
    },
    onError: (error) => toast.error(error.message),
  })
  const remove = async () => {
    const agreed = await prompt({
      title: t("editor.deleteTitle"),
      description: t("editor.deleteText"),
      confirmText: t("editor.delete"),
      cancelText: t("back"),
    })
    if (agreed) {
      act.mutate({ action: "", method: "DELETE" })
    }
  }

  const shown = (["recipients", "queued", "sent", "delivered", "opened", "clicked", "bounced", "complained", "failed", "unknown"] as const)
    // The usual zeros say nothing; the main numbers stay.
    .filter((key) => ["recipients", "sent", "opened", "clicked"].includes(key) || stats?.[key])
  const share = (key: keyof Stats) =>
    stats && stats.sent && ["delivered", "opened", "clicked", "bounced", "complained"].includes(key)
      ? percent(stats[key] / stats.sent)
      : null

  return (
    <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-2">
      <Container className="divide-y p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-4">
          <div className="flex items-center gap-x-3">
            <Heading>{campaign.subject}</Heading>
            <StatusBadge color={CAMPAIGN_COLORS[status]}>{t(`status.${status}`)}</StatusBadge>
          </div>
          <div className="flex gap-x-2">
            {(status === "scheduled" || status === "sending") && (
              <Button size="small" variant="secondary" disabled={act.isPending} onClick={() => act.mutate({ action: "/pause" })}>
                {t(status === "sending" ? "editor.pause" : "editor.unschedule")}
              </Button>
            )}
            {status === "paused" && (
              <Button size="small" disabled={act.isPending} onClick={() => act.mutate({ action: "/resume" })}>
                {t("editor.resume")}
              </Button>
            )}
            <Button size="small" variant="secondary" disabled={act.isPending} onClick={() => act.mutate({ action: "/copy" })}>
              {t("editor.copy")}
            </Button>
            {status !== "sending" && (
              <Button size="small" variant="transparent" disabled={act.isPending} onClick={remove}>
                {t("editor.delete")}
              </Button>
            )}
          </div>
        </div>
        {campaign.note && <Text className="text-ui-fg-error px-6 py-4">{campaign.note}</Text>}
        {status === "scheduled" && campaign.scheduled_at && (
          <Text className="px-6 py-4">
            {t("editor.scheduledFor", {
              date: new Intl.DateTimeFormat(i18n.language, { dateStyle: "full", timeStyle: "short" }).format(new Date(campaign.scheduled_at)),
            })}{" "}
            {t("editor.people", { count: campaign.audience ?? 0 })}
          </Text>
        )}
        {stats && (
          <dl className="grid grid-cols-2 gap-6 px-6 py-5 md:grid-cols-4">
            {shown.map((key) => (
              <div key={key} title={key === "unknown" ? t("stats.unknownHint") : undefined}>
                <dt className="txt-compact-small text-ui-fg-subtle">{t(`stats.${key}`)}</dt>
                <dd className="h1-core tabular-nums">
                  {number(stats[key])}
                  {share(key) && <span className="txt-compact-small text-ui-fg-subtle ml-2">{share(key)}</span>}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </Container>
      <Preview
        draft={{
          subject: campaign.subject,
          preheader: campaign.preheader,
          format: campaign.format,
          content: campaign.content,
          locale: campaign.locale,
        }}
      />
    </div>
  )
}
