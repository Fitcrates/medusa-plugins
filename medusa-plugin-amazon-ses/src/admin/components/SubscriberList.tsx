import { EllipsisHorizontal } from "@medusajs/icons"
import {
  Button,
  Checkbox,
  Drawer,
  DropdownMenu,
  IconButton,
  Input,
  Label,
  Select,
  StatusBadge,
  Table,
  Text,
  Textarea,
  toast,
  usePrompt,
} from "@medusajs/ui"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { api, exportUrl, languageName, SUBSCRIBER_COLORS, type Subscriber } from "../lib/api"
import { Pages } from "./Pages"

const LIMIT = 20
const CHUNK = 2000

/** The address and the language are found wherever they stand, so files of most tools work as they are. */
function readList(text: string): { email: string; locale?: string }[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const cells = line.split(/[,;\t]/).map((cell) => cell.trim().replace(/^["'<]+|["'>]+$/g, ""))
    const email = cells.find((cell) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(cell))
    const locale = cells.find((cell) => /^[a-z]{2}(-[A-Za-z]{2})?$/.test(cell))
    return email ? [{ email, ...(locale ? { locale } : {}) }] : []
  })
}

function AddDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation("sesNewsletter")
  const client = useQueryClient()
  const [email, setEmail] = useState("")
  const [locale, setLocale] = useState("")
  const [confirmed, setConfirmed] = useState(false)
  const add = useMutation({
    mutationFn: () => api("/subscribers", "POST", { email, locale: locale || null, confirmed }),
    onSuccess: () => {
      toast.success(t("subscribers.addedOne", { email }))
      setEmail("")
      setConfirmed(false)
      void client.invalidateQueries({ queryKey: ["ses-newsletter"] })
      onClose()
    },
    onError: (error) => toast.error(error.message),
  })
  return (
    <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>{t("subscribers.addTitle")}</Drawer.Title>
        </Drawer.Header>
        <Drawer.Body>
          <form
            id="nl-add"
            className="flex flex-col gap-y-4"
            onSubmit={(event) => {
              event.preventDefault()
              add.mutate()
            }}
          >
            <div className="flex flex-col gap-y-2">
              <Label htmlFor="nl-add-email" size="small" weight="plus">
                {t("subscribers.email")}
              </Label>
              <Input id="nl-add-email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
            </div>
            <div className="flex flex-col gap-y-2">
              <Label htmlFor="nl-add-locale" size="small" weight="plus">
                {t("subscribers.language")}
              </Label>
              <Input
                id="nl-add-locale"
                maxLength={5}
                placeholder="en"
                value={locale}
                onChange={(event) => setLocale(event.target.value)}
              />
            </div>
            <div className="flex items-start gap-x-2">
              <Checkbox id="nl-add-confirmed" checked={confirmed} onCheckedChange={(value) => setConfirmed(value === true)} />
              <div>
                <Label htmlFor="nl-add-confirmed" size="small">
                  {t("subscribers.confirmed")}
                </Label>
                <Text size="small" className="text-ui-fg-subtle">
                  {t("subscribers.confirmedHint")}
                </Text>
              </div>
            </div>
          </form>
        </Drawer.Body>
        <Drawer.Footer>
          <Button type="submit" form="nl-add" size="small" isLoading={add.isPending}>
            {t("subscribers.add")}
          </Button>
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  )
}

function ImportDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation("sesNewsletter")
  const client = useQueryClient()
  const [text, setText] = useState("")
  const [consent, setConsent] = useState(false)
  const rows = readList(text)
  const load = useMutation({
    mutationFn: async () => {
      const total = { added: 0, skipped: 0 }
      for (let start = 0; start < rows.length; start += CHUNK) {
        const part = await api<{ added: number; skipped: number }>("/subscribers/import", "POST", {
          rows: rows.slice(start, start + CHUNK),
          consent: true,
        })
        total.added += part.added
        total.skipped += part.skipped
      }
      return total
    },
    onSuccess: (total) => {
      toast.success(t("subscribers.imported", total))
      setText("")
      setConsent(false)
      onClose()
    },
    onError: (error) => toast.error(error.message),
    onSettled: () => client.invalidateQueries({ queryKey: ["ses-newsletter"] }),
  })
  return (
    <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>{t("subscribers.importTitle")}</Drawer.Title>
          <Drawer.Description>{t("subscribers.importText")}</Drawer.Description>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-auto">
          <Textarea
            aria-label={t("subscribers.importTitle")}
            rows={12}
            value={text}
            spellCheck={false}
            onChange={(event) => setText(event.target.value)}
          />
          <label className="txt-compact-small-plus text-ui-fg-interactive cursor-pointer">
            {t("subscribers.file")}
            <input
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              className="sr-only"
              onChange={async (event) => {
                const file = event.target.files?.[0]
                event.target.value = ""
                if (file) {
                  setText(await file.text())
                }
              }}
            />
          </label>
          <Text size="small">{t("subscribers.found", { count: rows.length })}</Text>
          <div className="flex items-start gap-x-2">
            <Checkbox id="nl-consent" checked={consent} onCheckedChange={(value) => setConsent(value === true)} />
            <Label htmlFor="nl-consent" size="small">
              {t("subscribers.consent")}
            </Label>
          </div>
        </Drawer.Body>
        <Drawer.Footer>
          <Button size="small" disabled={!rows.length || !consent} isLoading={load.isPending} onClick={() => load.mutate()}>
            {t("subscribers.import")}
          </Button>
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  )
}

export function SubscriberList() {
  const { t, i18n } = useTranslation("sesNewsletter")
  const client = useQueryClient()
  const prompt = usePrompt()
  const [offset, setOffset] = useState(0)
  const [text, setText] = useState("")
  const [q, setQ] = useState("")
  const [status, setStatus] = useState("all")
  const [drawer, setDrawer] = useState<"add" | "import" | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(text.trim())
      setOffset(0)
    }, 300)
    return () => clearTimeout(timer)
  }, [text])

  const query = new URLSearchParams({
    limit: String(LIMIT),
    offset: String(offset),
    ...(q ? { q } : {}),
    ...(status === "all" ? {} : { status }),
  })
  const { data } = useQuery({
    queryKey: ["ses-newsletter", "subscribers", query.toString()],
    queryFn: () => api<{ subscribers: Subscriber[]; count: number }>(`/subscribers?${query}`),
    placeholderData: keepPreviousData,
  })
  const act = useMutation({
    mutationFn: ({ path, method }: { path: string; method: string; done: string }) => api(path, method),
    onSuccess: (_, { done }) => toast.success(done),
    onError: (error) => toast.error(error.message),
    onSettled: () => client.invalidateQueries({ queryKey: ["ses-newsletter"] }),
  })

  const unblock = async ({ id, email }: Subscriber) => {
    const agreed = await prompt({
      variant: "confirmation",
      title: t("subscribers.unblockTitle", { email }),
      description: t("subscribers.unblockText"),
      confirmText: t("subscribers.unblock"),
      cancelText: t("back"),
    })
    if (agreed) {
      act.mutate({ path: `/subscribers/${id}/unblock`, method: "POST", done: t("subscribers.unblocked", { email }) })
    }
  }
  const erase = async ({ id, email }: Subscriber) => {
    const agreed = await prompt({
      title: t("subscribers.eraseTitle", { email }),
      description: t("subscribers.eraseText"),
      confirmText: t("subscribers.erase"),
      cancelText: t("back"),
    })
    if (agreed) {
      act.mutate({ path: `/subscribers/${id}`, method: "DELETE", done: t("subscribers.erased", { email }) })
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
        <div className="flex flex-wrap gap-2">
          <Input
            type="search"
            size="small"
            className="w-56"
            placeholder={t("subscribers.search")}
            aria-label={t("subscribers.search")}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <Select
            size="small"
            value={status}
            onValueChange={(value) => {
              setStatus(value)
              setOffset(0)
            }}
          >
            <Select.Trigger className="w-44" aria-label={t("campaigns.status")}>
              <Select.Value />
            </Select.Trigger>
            <Select.Content>
              <Select.Item value="all">{t("subscribers.all")}</Select.Item>
              {(Object.keys(SUBSCRIBER_COLORS) as Subscriber["status"][]).map((value) => (
                <Select.Item key={value} value={value}>
                  {t(`subscribers.status.${value}`)}
                </Select.Item>
              ))}
            </Select.Content>
          </Select>
        </div>
        <div className="flex gap-2">
          <Button size="small" variant="secondary" asChild>
            <a href={exportUrl}>{t("subscribers.export")}</a>
          </Button>
          <Button size="small" variant="secondary" onClick={() => setDrawer("import")}>
            {t("subscribers.import")}
          </Button>
          <Button size="small" variant="secondary" onClick={() => setDrawer("add")}>
            {t("subscribers.add")}
          </Button>
        </div>
      </div>
      {data && !data.count ? (
        <div className="px-6 py-16 text-center">
          <Text weight="plus">{t("subscribers.empty")}</Text>
          <Text size="small" className="text-ui-fg-subtle">
            {t("subscribers.emptyText")}
          </Text>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t("subscribers.email")}</Table.HeaderCell>
                <Table.HeaderCell>{t("campaigns.status")}</Table.HeaderCell>
                <Table.HeaderCell>{t("subscribers.language")}</Table.HeaderCell>
                <Table.HeaderCell>{t("subscribers.source")}</Table.HeaderCell>
                <Table.HeaderCell>{t("subscribers.added")}</Table.HeaderCell>
                <Table.HeaderCell />
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {data?.subscribers.map((subscriber) => (
                <Table.Row key={subscriber.id}>
                  <Table.Cell>{subscriber.email}</Table.Cell>
                  <Table.Cell>
                    <StatusBadge color={SUBSCRIBER_COLORS[subscriber.status]}>
                      {t(`subscribers.status.${subscriber.status}`)}
                    </StatusBadge>
                  </Table.Cell>
                  <Table.Cell>{subscriber.locale ? languageName(subscriber.locale, i18n.language) : "–"}</Table.Cell>
                  <Table.Cell>{subscriber.source ?? "–"}</Table.Cell>
                  <Table.Cell className="whitespace-nowrap">
                    {new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(new Date(subscriber.created_at))}
                  </Table.Cell>
                  <Table.Cell className="w-10">
                    <DropdownMenu>
                      <DropdownMenu.Trigger asChild>
                        <IconButton size="small" variant="transparent" aria-label={subscriber.email}>
                          <EllipsisHorizontal />
                        </IconButton>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Content align="end">
                        {["pending", "subscribed"].includes(subscriber.status) && (
                          <DropdownMenu.Item
                            onClick={() =>
                              act.mutate({
                                path: `/subscribers/${subscriber.id}/unsubscribe`,
                                method: "POST",
                                done: t("subscribers.unsubscribed", { email: subscriber.email }),
                              })
                            }
                          >
                            {t("subscribers.unsubscribe")}
                          </DropdownMenu.Item>
                        )}
                        {["bounced", "complained"].includes(subscriber.status) && (
                          <DropdownMenu.Item onClick={() => unblock(subscriber)}>{t("subscribers.unblock")}</DropdownMenu.Item>
                        )}
                        <DropdownMenu.Item onClick={() => erase(subscriber)}>{t("subscribers.erase")}</DropdownMenu.Item>
                      </DropdownMenu.Content>
                    </DropdownMenu>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </div>
      )}
      <Pages offset={offset} limit={LIMIT} count={data?.count ?? 0} onChange={setOffset} />
      <AddDrawer open={drawer === "add"} onClose={() => setDrawer(null)} />
      <ImportDrawer open={drawer === "import"} onClose={() => setDrawer(null)} />
    </>
  )
}
