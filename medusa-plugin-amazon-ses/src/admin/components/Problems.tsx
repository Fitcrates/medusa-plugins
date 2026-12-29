import { Alert } from "@medusajs/ui"
import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { api, type Status } from "../lib/api"

export const useStatus = () => useQuery({ queryKey: ["ses-newsletter", "status"], queryFn: () => api<Status>("") })

/** What stops the newsletter from working well, the worst first. */
export function Problems({ status }: { status: Status }) {
  const { t } = useTranslation("sesNewsletter")
  const { account } = status
  const errors = [
    // A key that may only send can't read the account, and that is fine.
    status.problem && !/not authorized/i.test(status.problem) && status.problem,
    account && !account.sending && t("problems.sending"),
    status.campaign_problem && t("problems.backendUrl"),
    status.verified === false && t("problems.unverified", { from: status.from }),
  ].filter(Boolean)
  const warnings = [
    status.demo && t("problems.demo"),
    account && !account.production && t("problems.sandbox"),
    !status.address && t("problems.address"),
    !status.demo && !status.webhook.enabled && t("problems.webhook"),
  ].filter(Boolean)

  if (!status.enabled) {
    return <Alert variant="error">{t("problems.off", { problem: status.problem })}</Alert>
  }
  return (
    <>
      {errors.map((text) => (
        <Alert key={String(text)} variant="error">
          {text}
        </Alert>
      ))}
      {warnings.map((text) => (
        <Alert key={String(text)} variant="warning">
          {text}
        </Alert>
      ))}
    </>
  )
}
