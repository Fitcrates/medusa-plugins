import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { moduleOf } from "../../../../utils"

const COLUMNS = ["email", "status", "locale", "source", "consented_at", "confirmed_at", "unsubscribed_at"] as const
const PAGE = 1000

function cell(value: unknown): string {
  const text = value instanceof Date ? value.toISOString() : String(value ?? "")
  // A spreadsheet would run a cell that starts like a formula.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service = moduleOf(req)
  res.set({
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": 'attachment; filename="subscribers.csv"',
    "Cache-Control": "private, no-store",
  })
  res.write(`${COLUMNS.join(",")}\n`)
  for (let last = ""; ; ) {
    const rows = await service.listSesNewsletterSubscribers(last ? { id: { $gt: last } } : {}, {
      select: ["id", ...COLUMNS],
      order: { id: "ASC" },
      take: PAGE,
    })
    res.write(rows.map((row) => `${COLUMNS.map((key) => cell(row[key])).join(",")}\n`).join(""))
    if (rows.length < PAGE) {
      break
    }
    last = rows[rows.length - 1].id
  }
  res.end()
}
