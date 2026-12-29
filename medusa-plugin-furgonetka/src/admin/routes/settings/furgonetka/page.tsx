import { defineRouteConfig } from "@medusajs/admin-sdk"
import { Badge, Button, Container, Copy, Heading, StatusBadge, Text, toast, usePrompt } from "@medusajs/ui"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { useSearchParams } from "react-router-dom"
import { api, type Status } from "../../../lib/api"

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="grid grid-cols-1 gap-2 px-6 py-4 md:grid-cols-[180px_1fr]">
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

const FurgonetkaSettingsPage = () => {
  const { t, i18n } = useTranslation("furgonetka")
  const client = useQueryClient()
  const prompt = usePrompt()
  const [params, setParams] = useSearchParams()
  const { data: status, error } = useQuery({ queryKey: ["furgonetka", "status"], queryFn: () => api<Status>("") })

  const signIn = params.get("sign_in")
  useEffect(() => {
    if (signIn) {
      if (signIn === "connected") {
        toast.success(t("settings.signedIn"))
      } else {
        toast.error(t("settings.signInFailed"))
      }
      setParams({}, { replace: true })
    }
  }, [signIn, setParams, t])

  const connect = useMutation({
    mutationFn: () => api<{ url: string }>("/connection", "POST"),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (failure) => toast.error(failure.message),
  })
  const disconnect = useMutation({
    mutationFn: () => api("/connection", "DELETE"),
    onSuccess: () => client.invalidateQueries({ queryKey: ["furgonetka"] }),
    onError: (failure) => toast.error(failure.message),
  })

  const askToDisconnect = async () => {
    const agreed = await prompt({
      title: t("settings.disconnect"),
      description: t("settings.disconnectText"),
      confirmText: t("settings.disconnect"),
      cancelText: t("back"),
    })
    if (agreed) {
      disconnect.mutate()
    }
  }

  return (
    <Container className="divide-y p-0">
      <div className="px-6 py-4">
        <Heading>{t("title")}</Heading>
        <Note>{t("settings.intro")}</Note>
      </div>
      {error && <Text className="text-ui-fg-error px-6 py-4">{error.message}</Text>}
      {status && !status.enabled && (
        <Section title={t("settings.off")}>
          <Note>{status.problem}</Note>
        </Section>
      )}
      {status?.enabled && (
        <>
          {(status.demo || status.environment === "sandbox") && (
            <Text size="small" className="text-ui-tag-orange-text px-6 py-4">
              {t(status.demo ? "settings.demo" : "settings.sandbox")}
            </Text>
          )}
          <Section title={t("settings.account")}>
            <div className="flex items-center gap-x-3">
              <StatusBadge color={status.connected ? "green" : "grey"}>
                {t(status.connected ? "settings.connected" : "settings.notConnected")}
              </StatusBadge>
              {status.company && <Text size="small">{status.company}</Text>}
            </div>
            {status.problem && (
              <Text size="small" className="text-ui-fg-error">
                {status.problem}
              </Text>
            )}
            {!status.demo && (
              <div className="flex gap-x-2">
                <Button
                  size="small"
                  variant={status.connected ? "secondary" : "primary"}
                  isLoading={connect.isPending}
                  onClick={() => connect.mutate()}
                >
                  {t(status.connected ? "settings.reconnect" : "settings.connect")}
                </Button>
                {status.connected && (
                  <Button size="small" variant="transparent" onClick={askToDisconnect}>
                    {t("settings.disconnect")}
                  </Button>
                )}
              </div>
            )}
          </Section>
          {!status.demo && (
            <Section title={t("settings.redirect")}>
              <div className="flex items-center gap-x-2">
                <code className="txt-compact-small break-all">{status.redirect_uri}</code>
                <Copy content={status.redirect_uri} />
              </div>
              <Note>{t("settings.redirectHint")}</Note>
            </Section>
          )}
          {status.services.length > 0 && (
            <Section title={t("settings.carriers")}>
              <div className="flex flex-wrap gap-2">
                {status.services.map((service) => (
                  <Badge key={service.id} size="small">
                    {service.name}
                    {service.own_contract && `, ${t("settings.own")}`}
                  </Badge>
                ))}
              </div>
            </Section>
          )}
          <Section title={t("settings.sender")}>
            {Object.values(status.sender).some(Boolean) && (
              <Text size="small">{Object.values(status.sender).filter(Boolean).join(", ")}</Text>
            )}
            {status.missing_sender.length > 0 && (
              <Text size="small" className="text-ui-fg-error">
                {t("settings.missing", { fields: status.missing_sender.map((field) => `sender.${field}`).join(", ") })}
              </Text>
            )}
            <Note>{t("settings.senderHint")}</Note>
          </Section>
          <Section title={t("settings.behaviour")}>
            <Note>{t(status.prepare ? "settings.prepareOn" : "settings.prepareOff")}</Note>
            <Note>
              {t(status.auto_order && status.prepare ? "settings.autoOn" : "settings.autoOff", {
                price: new Intl.NumberFormat(i18n.language, { style: "currency", currency: "PLN" }).format(
                  status.auto_order_limit
                ),
              })}
            </Note>
            <Note>{t(`settings.shipped.${status.mark_shipped}`)}</Note>
          </Section>
        </>
      )}
    </Container>
  )
}

export const config = defineRouteConfig({ label: "Furgonetka" })

export const handle = { breadcrumb: () => "Furgonetka" }

export default FurgonetkaSettingsPage
