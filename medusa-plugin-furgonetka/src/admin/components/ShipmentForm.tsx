import { Button, FocusModal, Heading, Input, Label, Select, Text } from "@medusajs/ui"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { api, type OrderState, type Parcel, type Shipment } from "../lib/api"

type Point = { code: string; name: string; street: string; postcode: string; city: string }
export type Changes = {
  service: string
  service_id: number | null
  delivery: "address" | "point"
  point_id: string | null
  parcels: Parcel[]
  contents: string | null
  cod_amount: number | null
}

const SIZES = ["weight", "length", "width", "height"] as const
type Fields = Record<(typeof SIZES)[number] | "value", string>

const EMPTY: Fields = { weight: "1", length: "30", width: "20", height: "15", value: "" }
/** People type a comma for decimals. */
const toNumber = (value: string) => Number(value.replace(",", "."))

function PointField({ service, value, onChange }: { service: string; value: string; onChange: (code: string) => void }) {
  const { t } = useTranslation("furgonetka")
  const [text, setText] = useState(value)
  const [search, setSearch] = useState("")
  const [chosen, setChosen] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 400)
    return () => clearTimeout(timer)
  }, [text])
  const searching = search.length > 2 && text !== chosen
  const { data } = useQuery({
    queryKey: ["furgonetka", "points", service, search],
    queryFn: () => api<{ points: Point[] }>(`/points?${new URLSearchParams({ service, q: search, limit: "6" })}`),
    enabled: searching,
  })

  return (
    <div className="flex flex-col gap-y-2">
      <Label htmlFor="fg-point" size="small" weight="plus">
        {t("form.point")}
      </Label>
      <Input
        id="fg-point"
        value={text}
        placeholder={t("form.pointHint")}
        autoComplete="off"
        onChange={(event) => {
          setText(event.target.value)
          // Only a point from the list counts, so a town never ends up as a code.
          setChosen("")
          onChange("")
        }}
      />
      {searching && data && !data.points.length && (
        <Text size="small" className="text-ui-fg-subtle">
          {t("form.noPoints")}
        </Text>
      )}
      {searching && Boolean(data?.points.length) && (
        <ul className="border-ui-border-base divide-y rounded-md border">
          {data!.points.map((point) => (
            <li key={point.code}>
              <button
                type="button"
                className="hover:bg-ui-bg-base-hover w-full px-3 py-2 text-left"
                onClick={() => {
                  setText(point.code)
                  setChosen(point.code)
                  onChange(point.code)
                }}
              >
                <Text size="small" weight="plus">
                  {point.code}
                </Text>
                <Text size="small" className="text-ui-fg-subtle">
                  {point.name}, {point.street}, {point.postcode} {point.city}
                </Text>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

type Props = {
  state: OrderState
  shipment: Shipment | null
  saving: boolean
  onSave: (changes: Changes) => void
  onClose: () => void
}

export function ShipmentForm({ state, shipment, saving, onSave, onClose }: Props) {
  const { t } = useTranslation("furgonetka")
  const [choiceId, setChoiceId] = useState(() => {
    const same = state.choices.filter(
      (choice) => choice.service === shipment?.service && choice.delivery === shipment.delivery
    )
    return (same.find((choice) => choice.service_id === shipment?.service_id) ?? same[0])?.id ?? ""
  })
  const [point, setPoint] = useState(shipment?.point_id ?? "")
  const [parcels, setParcels] = useState<Fields[]>(() =>
    shipment
      ? shipment.parcels.map((parcel) => ({
          weight: String(parcel.weight),
          length: String(parcel.length),
          width: String(parcel.width),
          height: String(parcel.height),
          value: parcel.value ? String(parcel.value) : "",
        }))
      : [EMPTY]
  )
  const [contents, setContents] = useState(shipment?.contents ?? "")
  const [cod, setCod] = useState(shipment?.cod_amount ? String(shipment.cod_amount) : "")
  const choice = state.choices.find((entry) => entry.id === choiceId)

  const valid =
    choice &&
    (choice.delivery === "address" || point) &&
    parcels.every((parcel) => SIZES.every((size) => toNumber(parcel[size]) > 0)) &&
    (!cod || toNumber(cod) > 0)

  const update = (index: number, key: keyof Fields, value: string) =>
    setParcels((all) => all.map((parcel, position) => (position === index ? { ...parcel, [key]: value } : parcel)))

  const submit = () => {
    if (!choice || !valid) {
      return
    }
    onSave({
      service: choice.service,
      service_id: choice.service_id,
      delivery: choice.delivery,
      point_id: choice.delivery === "point" ? point : null,
      parcels: parcels.map((parcel) => ({
        weight: toNumber(parcel.weight),
        length: toNumber(parcel.length),
        width: toNumber(parcel.width),
        height: toNumber(parcel.height),
        ...(toNumber(parcel.value) > 0 ? { value: toNumber(parcel.value) } : {}),
      })),
      contents: contents.trim() || null,
      cod_amount: cod ? toNumber(cod) : null,
    })
  }

  return (
    <FocusModal open onOpenChange={(open) => !open && onClose()}>
      <FocusModal.Content>
        <form
          className="flex h-full flex-col overflow-hidden"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <FocusModal.Header>
            <Button type="submit" size="small" disabled={!valid} isLoading={saving}>
              {t("form.save")}
            </Button>
          </FocusModal.Header>
          <FocusModal.Body className="flex flex-1 justify-center overflow-auto px-6 py-10">
            <div className="flex w-full max-w-[640px] flex-col gap-y-6">
              <FocusModal.Title asChild>
                <Heading>{t("form.title")}</Heading>
              </FocusModal.Title>
              <div className="flex flex-col gap-y-2">
                <Label size="small" weight="plus">
                  {t("form.carrier")}
                </Label>
                <Select
                  value={choiceId}
                  onValueChange={(id) => {
                    setChoiceId(id)
                    setPoint("")
                  }}
                >
                  <Select.Trigger aria-label={t("form.carrier")}>
                    <Select.Value placeholder={t("form.carrier")} />
                  </Select.Trigger>
                  <Select.Content>
                    {state.choices.map((entry) => (
                      <Select.Item key={entry.id} value={entry.id}>
                        {entry.name}
                      </Select.Item>
                    ))}
                  </Select.Content>
                </Select>
              </div>
              {choice?.delivery === "point" && (
                <PointField key={choice.id} service={choice.service} value={point} onChange={setPoint} />
              )}
              {parcels.map((parcel, index) => (
                <div key={index} role="group" aria-label={t("form.parcel", { number: index + 1 })} className="flex flex-col gap-y-3">
                  <div className="flex items-center justify-between">
                    <Text size="small" weight="plus">
                      {t("form.parcel", { number: index + 1 })}
                    </Text>
                    {parcels.length > 1 && (
                      <Button
                        type="button"
                        size="small"
                        variant="transparent"
                        onClick={() => setParcels((all) => all.filter((_, position) => position !== index))}
                      >
                        {t("form.remove")}
                      </Button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                    {([...SIZES, "value"] as const).map((key) => (
                      <div key={key} className="flex flex-col justify-end gap-y-1">
                        <Label htmlFor={`fg-${index}-${key}`} size="xsmall">
                          {t(`form.${key}`)}
                        </Label>
                        <Input
                          id={`fg-${index}-${key}`}
                          inputMode="decimal"
                          value={parcel[key]}
                          onChange={(event) => update(index, key, event.target.value)}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              <div>
                <Button
                  type="button"
                  size="small"
                  variant="secondary"
                  onClick={() => setParcels((all) => [...all, { ...all[all.length - 1] }])}
                >
                  {t("form.add")}
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="flex flex-col gap-y-1">
                  <Label htmlFor="fg-contents" size="small" weight="plus">
                    {t("form.contents")}
                  </Label>
                  <Input
                    id="fg-contents"
                    value={contents}
                    maxLength={30}
                    onChange={(event) => setContents(event.target.value)}
                  />
                </div>
                {state.cod && (
                  <div className="flex flex-col gap-y-1">
                    <Label htmlFor="fg-cod" size="small" weight="plus">
                      {t("form.cod")}
                    </Label>
                    <Input id="fg-cod" inputMode="decimal" value={cod} onChange={(event) => setCod(event.target.value)} />
                  </div>
                )}
              </div>
            </div>
          </FocusModal.Body>
        </form>
      </FocusModal.Content>
    </FocusModal>
  )
}
