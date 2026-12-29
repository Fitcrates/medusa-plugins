import { Button } from "@medusajs/ui"
import { useTranslation } from "react-i18next"

type Props = { offset: number; limit: number; count: number; onChange: (offset: number) => void }

export function Pages({ offset, limit, count, onChange }: Props) {
  const { t } = useTranslation("sesNewsletter")
  if (count <= limit) {
    return null
  }
  return (
    <div className="flex items-center justify-between px-6 py-3">
      <span className="txt-compact-small text-ui-fg-subtle tabular-nums">
        {offset + 1}–{Math.min(offset + limit, count)} / {count}
      </span>
      <div className="flex gap-x-2">
        <Button size="small" variant="transparent" disabled={!offset} onClick={() => onChange(Math.max(0, offset - limit))}>
          {t("previous")}
        </Button>
        <Button size="small" variant="transparent" disabled={offset + limit >= count} onClick={() => onChange(offset + limit)}>
          {t("next")}
        </Button>
      </div>
    </div>
  )
}
