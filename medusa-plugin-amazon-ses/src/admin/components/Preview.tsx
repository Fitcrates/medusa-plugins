import { Container, Heading } from "@medusajs/ui"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { api, type Draft } from "../lib/api"

/** Rendered by the server, so it is the very e-mail that goes out. */
export function Preview({ draft }: { draft: Draft }) {
  const { t } = useTranslation("sesNewsletter")
  const key = JSON.stringify(draft)
  const [settled, setSettled] = useState(key)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(key), 400)
    return () => clearTimeout(timer)
  }, [key])
  const { data } = useQuery({
    queryKey: ["ses-newsletter", "preview", settled],
    queryFn: () => api<{ html: string }>("/preview", "POST", JSON.parse(settled)),
    placeholderData: keepPreviousData,
  })
  return (
    <Container className="overflow-hidden p-0 xl:sticky xl:top-3">
      <Heading level="h2" className="border-b px-6 py-4">
        {t("editor.preview")}
      </Heading>
      {/* The sandbox keeps scripts of somebody's own HTML out of the admin. */}
      <iframe title={t("editor.preview")} sandbox="" srcDoc={data?.html ?? ""} className="h-[70vh] w-full bg-white" />
    </Container>
  )
}
