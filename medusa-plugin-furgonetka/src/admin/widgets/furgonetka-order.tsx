import { defineWidgetConfig } from "@medusajs/admin-sdk"
import type { AdminOrder, DetailWidgetProps } from "@medusajs/framework/types"
import { Button, Container, Heading, StatusBadge, Text, toast, usePrompt } from "@medusajs/ui"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"
import { ShipmentForm, type Changes } from "../components/ShipmentForm"
import { api, openLabel, type OrderState, type Shipment } from "../lib/api"

const COLORS = {
  problem: "orange",
  draft: "blue",
  ordering: "grey",
  ordered: "green",
  in_transit: "blue",
  delivered: "green",
  returned: "orange",
  canceled: "grey",
} as const

/** Furgonetka's message about the carrier's terms is meant for programmers, so only its link is used. */
const termsUrl = (message: string) => message.match(/https:\/\/(?:[a-z]+\.)?furgonetka\.pl\/konto\/regulaminy/)?.[0]

const FurgonetkaOrderWidget = ({ data: order }: DetailWidgetProps<AdminOrder>) => {
  const { t, i18n } = useTranslation("furgonetka")
  const client = useQueryClient()
  const prompt = usePrompt()
  const [editing, setEditing] = useState<string | null>(null)
  const pln = (amount: number) =>
    new Intl.NumberFormat(i18n.language, { style: "currency", currency: "PLN" }).format(amount)

  const key = ["furgonetka", "order", order.id]
  const { data: state } = useQuery({
    // The fulfillments are in the key, so a new one shows up without reloading the page.
    queryKey: [...key, order.fulfillments?.map((entry) => entry.id + (entry.canceled_at ?? "")).join()],
    queryFn: () => api<OrderState>(`/orders/${order.id}`),
    refetchInterval: ({ state: { data, dataUpdateCount } }) => {
      const ordering = data?.shipments.some((entry) => entry.status === "ordering" || entry.busy)
      // The draft appears a moment after the fulfillment.
      const expected = data?.fulfillments.some(
        (entry) => entry.ours && !entry.shipped && !entry.canceled && !data.shipments.some((sent) => sent.fulfillment_id === entry.id)
      )
      return data?.connected && (ordering || (expected && dataUpdateCount < 10)) ? 3000 : false
    },
  })

  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown; done?: string }) =>
      api<{ shipment: Shipment }>(path, "POST", body),
    onSuccess: ({ shipment }, { done }) => {
      setEditing(null)
      if (shipment.status === "ordering") {
        toast.info(t("order.ordering"))
      } else if (done && !shipment.error) {
        toast.success(done)
      }
    },
    onError: (error) => toast.error(termsUrl(error.message) ? t("order.terms") : error.message),
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  })

  const relevant = state?.connected || state?.shipments.length || state?.fulfillments.some((entry) => entry.ours)
  if (!state?.enabled || !relevant) {
    return null
  }

  const save = (fulfillmentId: string, changes: Changes) =>
    act.mutate({ path: "/shipments", body: { order_id: order.id, fulfillment_id: fulfillmentId, changes } })

  const purchase = async (shipment: Shipment) => {
    const price = pln(shipment.price_gross!)
    const agreed = await prompt({
      variant: "confirmation",
      title: t("order.orderTitle"),
      description: t("order.orderText", { price }),
      confirmText: t("order.order", { price }),
      cancelText: t("back"),
    })
    if (agreed) {
      act.mutate({
        path: `/shipments/${shipment.id}/order`,
        body: { price_gross: shipment.price_gross },
        done: t("order.ordered"),
      })
    }
  }

  const cancel = async (shipment: Shipment) => {
    const agreed = await prompt({
      title: t("order.cancelTitle"),
      description: t("order.cancelText"),
      confirmText: t("order.cancel"),
      cancelText: t("back"),
    })
    if (agreed) {
      act.mutate({ path: `/shipments/${shipment.id}/cancel`, done: t("order.canceled") })
    }
  }

  // Numbered as Medusa does it on the same page, where canceled ones count too.
  const numberOf = (id: string) => (order.fulfillments ?? []).findIndex((entry) => entry.id === id) + 1
  const rows = state.fulfillments
    .map((entry, index) => ({
      ...entry,
      number: numberOf(entry.id) || index + 1,
      shipment: state.shipments.find((sent) => sent.fulfillment_id === entry.id) ?? null,
    }))
    // One that went out another way doesn't need a label.
    .filter((entry) => entry.shipment || !entry.shipped)
  const edited = rows.find((entry) => entry.id === editing)

  return (
    <Container className="divide-y p-0">
      <div className="flex items-start justify-between gap-x-4 px-6 py-4">
        <div>
          <Heading level="h2">{t("title")}</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            {t(state.connected ? "order.intro" : "order.notConnected")}
          </Text>
        </div>
        {!state.connected && (
          <Button size="small" variant="secondary" asChild>
            <Link to="/settings/furgonetka">{t("order.openSettings")}</Link>
          </Button>
        )}
      </div>

      {state.connected && !rows.length && (
        <Text size="small" className="text-ui-fg-subtle px-6 py-4">
          {t("order.none")}
        </Text>
      )}

      {rows.map(({ id, number, shipment, shipped, canceled }) => {
        const editable =
          state.connected && !shipped && !canceled && !shipment?.busy && (!shipment || ["problem", "draft", "canceled"].includes(shipment.status))
        const messages = shipment?.busy
          ? []
          : [
              ...(shipment?.error ? [shipment.error] : []),
              ...(shipment?.issues ?? []).map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message)),
            ]
        return (
          <div key={id} className="flex flex-col gap-y-3 px-6 py-4">
            <div className="flex items-center justify-between gap-x-4">
              <Text size="small" weight="plus">
                {t("order.fulfillment", { number })}
              </Text>
              {shipment && (
                <StatusBadge color={shipment.busy ? "grey" : COLORS[shipment.status]}>
                  {t(shipment.busy ? "status.busy" : `status.${shipment.status}`)}
                </StatusBadge>
              )}
            </div>

            {shipment && (
              <Text size="small" className="text-ui-fg-subtle">
                {[
                  state.carriers[shipment.service] ?? shipment.service,
                  shipment.point_id && t("order.point", { code: shipment.point_id }),
                  ...shipment.parcels.map(
                    (parcel) => `${parcel.length} × ${parcel.width} × ${parcel.height} cm, ${parcel.weight.toLocaleString(i18n.language)} kg`
                  ),
                  shipment.cod_amount && t("order.cod", { price: pln(shipment.cod_amount) }),
                  shipment.price_gross !== null && pln(shipment.price_gross),
                  shipment.price_net !== null && t("order.net", { price: pln(shipment.price_net) }),
                  shipment.price_info,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </Text>
            )}
            {canceled && (
              <Text size="small" className="text-ui-tag-orange-text">
                {t("order.leftover")}
              </Text>
            )}
            {shipment?.estimated && editable && (
              <Text size="small" className="text-ui-tag-orange-text">
                {t("order.estimated")}
              </Text>
            )}
            {[...new Set(messages)].map((message) => (
              <Text key={message} size="small" className="text-ui-fg-error">
                {termsUrl(message) ? (
                  <>
                    {t("order.terms")}{" "}
                    <a href={termsUrl(message)} target="_blank" rel="noreferrer" className="text-ui-fg-interactive">
                      {t("order.openTerms")}
                    </a>
                  </>
                ) : (
                  message
                )}
              </Text>
            ))}
            {shipment?.tracking?.map((entry) => (
              <Text key={entry.number} size="small">
                {entry.url ? (
                  <a href={entry.url} target="_blank" rel="noreferrer" className="text-ui-fg-interactive">
                    {entry.number}
                  </a>
                ) : (
                  entry.number
                )}
                {entry.description && <span className="text-ui-fg-subtle"> {entry.description}</span>}
              </Text>
            ))}

            <div className="flex flex-wrap gap-2">
              {shipment?.status === "draft" && editable && (
                <Button size="small" disabled={act.isPending} onClick={() => purchase(shipment)}>
                  {t("order.order", { price: pln(shipment.price_gross!) })}
                </Button>
              )}
              {shipment && ["ordered", "in_transit", "delivered"].includes(shipment.status) && (
                <Button
                  size="small"
                  onClick={() => openLabel(shipment.id).catch((error: Error) => toast.error(error.message))}
                >
                  {t("order.label")}
                </Button>
              )}
              {editable && (
                <Button size="small" variant="secondary" disabled={act.isPending} onClick={() => setEditing(id)}>
                  {t(!shipment ? "order.prepare" : shipment.status === "canceled" ? "order.prepareAgain" : "order.change")}
                </Button>
              )}
              {shipment && ["ordering", "ordered", "in_transit"].includes(shipment.status) && (
                <Button
                  size="small"
                  variant="secondary"
                  disabled={act.isPending}
                  onClick={() => act.mutate({ path: `/shipments/${shipment.id}/sync` })}
                >
                  {t("order.refresh")}
                </Button>
              )}
              {shipment?.status === "ordered" && (
                <Button size="small" variant="transparent" disabled={act.isPending} onClick={() => cancel(shipment)}>
                  {t("order.cancel")}
                </Button>
              )}
            </div>
          </div>
        )
      })}

      {edited && (
        <ShipmentForm
          state={state}
          shipment={edited.shipment}
          saving={act.isPending}
          onClose={() => setEditing(null)}
          onSave={(changes) => save(edited.id, changes)}
        />
      )}
    </Container>
  )
}

export const config = defineWidgetConfig({ zone: "order.details.side.before" })

export default FurgonetkaOrderWidget
