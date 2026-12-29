import { Copy, StatusBadge, Text } from "@medusajs/ui"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import type { Status } from "../lib/api"

const Row = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="grid grid-cols-1 gap-2 px-6 py-4 md:grid-cols-[200px_1fr]">
    <Text size="small" weight="plus">
      {title}
    </Text>
    <div className="flex flex-col gap-y-2">{children}</div>
  </div>
)

const Note = ({ children }: { children: ReactNode }) => (
  <Text size="small" className="text-ui-fg-subtle">
    {children}
  </Text>
)

/** Read only: these settings live in medusa-config.ts, next to the keys. */
export function Settings({ status }: { status: Status }) {
  const { t, i18n } = useTranslation("sesNewsletter")
  const number = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const { account, webhook } = status
  return (
    <div className="divide-y">
      <Row title={t("settings.sender")}>
        <div className="flex items-center gap-x-3">
          <Text size="small">{status.from}</Text>
          {status.verified !== null && (
            <StatusBadge color={status.verified ? "green" : "red"}>
              {t(status.verified ? "settings.verified" : "settings.notVerified")}
            </StatusBadge>
          )}
        </div>
      </Row>
      <Row title={t("settings.address")}>
        <Text size="small">{status.address || t("settings.noAddress")}</Text>
      </Row>
      <Row title={t("settings.account")}>
        <Note>
          {account
            ? t("settings.limits", {
                sent: number(account.sentToday),
                daily: number(account.daily),
                rate: number(account.perSecond),
              })
            : (status.problem ?? t("settings.noAccount"))}
        </Note>
        {!account && status.problem && <Note>{t("settings.noAccount")}</Note>}
      </Row>
      <Row title={t("settings.signup")}>
        <Note>{t(status.double_opt_in ? "settings.doubleOn" : "settings.doubleOff")}</Note>
      </Row>
      <Row title={t("settings.events")}>
        <Note>{t(webhook.enabled ? "settings.eventsOn" : "settings.eventsOff")}</Note>
        <div className="flex items-center gap-x-2">
          <code className="txt-compact-small break-all">{webhook.url}</code>
          <Copy content={webhook.url} />
        </div>
        <Note>
          {status.configuration_set ? t("settings.set", { name: status.configuration_set }) : t("settings.noSet")}
        </Note>
      </Row>
    </div>
  )
}
