import { Button, Container, DatePicker, FocusModal, Heading, Input, Label, RadioGroup, Select, Text, Textarea, toast } from "@medusajs/ui"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"
import { api, languageName, type Campaign, type Draft, type Status } from "../lib/api"
import { Preview } from "./Preview"

const EMPTY: Draft = { subject: "", preheader: null, format: "text", content: "", locale: null }
const EVERYBODY = "all"

function pick({ subject, preheader, format, content, locale }: Draft): Draft {
  return { subject, preheader, format, content, locale }
}

function TestModal({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { t } = useTranslation("sesNewsletter")
  const [to, setTo] = useState("")
  const send = useMutation({
    mutationFn: () => api("/send-test", "POST", { ...draft, to }),
    onSuccess: () => {
      toast.success(t("editor.testSent", { email: to }))
      onClose()
    },
    onError: (error) => toast.error(error.message),
  })
  return (
    <FocusModal open onOpenChange={(open) => !open && onClose()}>
      <FocusModal.Content className="mx-auto my-auto h-fit max-w-lg">
        <form
          onSubmit={(event) => {
            event.preventDefault()
            send.mutate()
          }}
        >
          <FocusModal.Header>
            <FocusModal.Title>{t("editor.testTitle")}</FocusModal.Title>
          </FocusModal.Header>
          <FocusModal.Body className="flex flex-col gap-y-4 p-6">
            <Text size="small" className="text-ui-fg-subtle">
              {t("editor.testText")}
            </Text>
            <div className="flex flex-col gap-y-2">
              <Label htmlFor="nl-test" size="small" weight="plus">
                {t("editor.testTo")}
              </Label>
              <Input id="nl-test" type="email" required value={to} onChange={(event) => setTo(event.target.value)} />
            </div>
          </FocusModal.Body>
          <FocusModal.Footer>
            <Button type="submit" size="small" isLoading={send.isPending}>
              {t("editor.test")}
            </Button>
          </FocusModal.Footer>
        </form>
      </FocusModal.Content>
    </FocusModal>
  )
}

function SendModal({ people, pending, onSend, onClose }: { people: number; pending: boolean; onSend: (at: Date | null) => void; onClose: () => void }) {
  const { t } = useTranslation("sesNewsletter")
  const [mode, setMode] = useState("now")
  const [at, setAt] = useState<Date | null>(null)
  const later = mode === "later"
  return (
    <FocusModal open onOpenChange={(open) => !open && onClose()}>
      <FocusModal.Content className="mx-auto my-auto h-fit max-w-lg">
        <FocusModal.Header>
          <FocusModal.Title>{t("editor.sendTitle")}</FocusModal.Title>
        </FocusModal.Header>
        <FocusModal.Body className="flex flex-col gap-y-5 p-6">
          <Text size="small">{t("editor.sendText", { count: people })}</Text>
          <RadioGroup value={mode} onValueChange={setMode}>
            {["now", "later"].map((value) => (
              <div key={value} className="flex items-center gap-x-3">
                <RadioGroup.Item id={`nl-${value}`} value={value} />
                <Label htmlFor={`nl-${value}`} size="small" weight="plus">
                  {t(`editor.${value}`)}
                </Label>
              </div>
            ))}
          </RadioGroup>
          {later && (
            <DatePicker aria-label={t("editor.when")} granularity="minute" minValue={new Date()} value={at} onChange={setAt} />
          )}
        </FocusModal.Body>
        <FocusModal.Footer>
          <Button size="small" variant="secondary" onClick={onClose}>
            {t("back")}
          </Button>
          <Button size="small" disabled={later && !at} isLoading={pending} onClick={() => onSend(later ? at : null)}>
            {t(later ? "editor.schedule" : "editor.now")}
          </Button>
        </FocusModal.Footer>
      </FocusModal.Content>
    </FocusModal>
  )
}

/** Writes a new campaign or changes a draft. */
export function CampaignEditor({ campaign, status }: { campaign: Campaign | null; status: Status }) {
  const { t, i18n } = useTranslation("sesNewsletter")
  const client = useQueryClient()
  const navigate = useNavigate()
  const [draft, setDraft] = useState<Draft>(campaign ? pick(campaign) : EMPTY)
  const [saved, setSaved] = useState(JSON.stringify(draft))
  const [modal, setModal] = useState<"test" | "send" | null>(null)
  const changed = JSON.stringify(draft) !== saved
  const set = (values: Partial<Draft>) => setDraft((current) => ({ ...current, ...values }))

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => changed && event.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [changed])

  const { locales } = status.subscribers
  const people = draft.locale
    ? (locales.find((entry) => entry.locale === draft.locale)?.count ?? 0)
    : status.subscribers.subscribed

  // Kept at once, so another try after an error changes this campaign instead of making a second one.
  const known = useRef(campaign?.id)
  const store = async () => {
    const { campaign: next } = await api<{ campaign: Campaign }>(
      known.current ? `/campaigns/${known.current}` : "/campaigns",
      "POST",
      draft
    )
    known.current = next.id
    setSaved(JSON.stringify(draft))
    return next
  }
  const finish = async (id: string) => {
    await client.invalidateQueries({ queryKey: ["ses-newsletter"] })
    if (!campaign) {
      navigate(`/newsletter/campaigns/${id}`, { replace: true })
    }
  }
  const save = useMutation({
    mutationFn: store,
    onSuccess: ({ id }) => {
      toast.success(t("editor.saved"))
      return finish(id)
    },
    onError: (error) => toast.error(error.message),
  })
  const send = useMutation({
    mutationFn: async (at: Date | null) => {
      const id = changed || !known.current ? (await store()).id : known.current
      await api(`/campaigns/${id}/schedule`, "POST", at ? { scheduled_at: at.toISOString() } : {})
      return { id, at }
    },
    onSuccess: ({ id, at }) => {
      toast.success(t(at ? "editor.scheduled" : "editor.started"))
      setModal(null)
      return finish(id)
    },
    onError: (error) => {
      toast.error(error.message)
      // The answer may have been lost after the campaign was taken, so show how it really is.
      return known.current && finish(known.current)
    },
  })

  const ready = Boolean(draft.subject.trim() && draft.content.trim())
  const text = draft.format === "text"

  return (
    <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-2">
      <Container className="divide-y p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-4">
          <Heading>{draft.subject || t("campaigns.new")}</Heading>
          <div className="flex gap-x-2">
            <Button size="small" variant="secondary" disabled={!ready} onClick={() => setModal("test")}>
              {t("editor.test")}
            </Button>
            <Button size="small" variant="secondary" disabled={!changed} isLoading={save.isPending} onClick={() => save.mutate()}>
              {t("editor.save")}
            </Button>
            <Button size="small" disabled={!ready || !people} onClick={() => setModal("send")}>
              {t("editor.send")}
            </Button>
          </div>
        </div>
        <div className="flex flex-col gap-y-5 px-6 py-5">
          <div className="flex flex-col gap-y-2">
            <Label htmlFor="nl-subject" size="small" weight="plus">
              {t("editor.subject")}
            </Label>
            <Input id="nl-subject" maxLength={200} value={draft.subject} onChange={(event) => set({ subject: event.target.value })} />
          </div>
          {text && (
            <div className="flex flex-col gap-y-2">
              <Label htmlFor="nl-preheader" size="small" weight="plus">
                {t("editor.preheader")}
              </Label>
              <Input
                id="nl-preheader"
                maxLength={200}
                placeholder={t("editor.preheaderHint")}
                value={draft.preheader ?? ""}
                onChange={(event) => set({ preheader: event.target.value || null })}
              />
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-y-2">
              <Label size="small" weight="plus">
                {t("editor.audience")}
              </Label>
              <Select
                value={draft.locale ?? EVERYBODY}
                onValueChange={(value) => set({ locale: value === EVERYBODY ? null : value })}
              >
                <Select.Trigger aria-label={t("editor.audience")}>
                  <Select.Value />
                </Select.Trigger>
                <Select.Content>
                  <Select.Item value={EVERYBODY}>{t("editor.everybody")}</Select.Item>
                  {[...new Set([...locales.map((entry) => entry.locale), draft.locale])]
                    .filter((code): code is string => Boolean(code))
                    .map((code) => (
                      <Select.Item key={code} value={code}>
                        {t("editor.language", { language: languageName(code, i18n.language) })}
                      </Select.Item>
                    ))}
                </Select.Content>
              </Select>
              <Text size="small" className="text-ui-fg-subtle">
                {t("editor.people", { count: people })}
              </Text>
            </div>
            <div className="flex flex-col gap-y-2">
              <Label size="small" weight="plus">
                {t("editor.format")}
              </Label>
              <Select value={draft.format} onValueChange={(value) => set({ format: value as Draft["format"] })}>
                <Select.Trigger aria-label={t("editor.format")}>
                  <Select.Value />
                </Select.Trigger>
                <Select.Content>
                  <Select.Item value="text">{t("editor.text")}</Select.Item>
                  <Select.Item value="html">{t("editor.html")}</Select.Item>
                </Select.Content>
              </Select>
            </div>
          </div>
          <div className="flex flex-col gap-y-2">
            <Label htmlFor="nl-content" size="small" weight="plus">
              {t("editor.content")}
            </Label>
            <Textarea
              id="nl-content"
              rows={18}
              className={text ? undefined : "font-mono"}
              spellCheck={text}
              value={draft.content}
              onChange={(event) => set({ content: event.target.value })}
            />
            <Text size="small" className="text-ui-fg-subtle">
              {text ? t("editor.textHint") : t("editor.htmlHint", { unsubscribe_url: "{{unsubscribe_url}}" })}
            </Text>
          </div>
        </div>
      </Container>
      <Preview draft={draft} />
      {modal === "test" && <TestModal draft={draft} onClose={() => setModal(null)} />}
      {modal === "send" && (
        <SendModal people={people} pending={send.isPending} onSend={(at) => send.mutate(at)} onClose={() => setModal(null)} />
      )}
    </div>
  )
}
