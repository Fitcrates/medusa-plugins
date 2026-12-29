"use client"

import { useEffect, useId, useRef, useState } from "react"

/** Copy this file and point-picker.css into your storefront. It needs only React. */

export type PickupPoint = {
  code: string
  name: string
  street?: string
  postcode?: string
  city?: string
  description?: string | null
  /** Kilometres from the place in the search field. */
  distance?: number | null
}

const TEXTS = {
  en: {
    search: "Find a pickup point",
    hint: "Town, address, postcode or code of the point",
    map: "Choose on a map",
    results: "Pickup points",
    chosen: "Chosen point",
    empty: "No points found. Try another address.",
    failed: "The points could not be loaded. Try again in a moment.",
    mapFailed: "The map could not be opened. Choose a point from the list.",
  },
  pl: {
    search: "Znajdź punkt odbioru",
    hint: "Miasto, adres, kod pocztowy lub kod punktu",
    map: "Wybierz na mapie",
    results: "Punkty odbioru",
    chosen: "Wybrany punkt",
    empty: "Nie ma takich punktów. Spróbuj podać inny adres.",
    failed: "Nie udało się wczytać punktów. Spróbuj ponownie za chwilę.",
    mapFailed: "Nie udało się otworzyć mapy. Wybierz punkt z listy.",
  },
}

export type PointPickerTexts = (typeof TEXTS)["en"]

export type PointPickerProps = {
  backendUrl: string
  publishableKey: string
  /** `data.service` of the shipping option, for example "inpost". */
  service: string
  /** Where to look first, for example the customer's address. */
  near?: string
  /** Only points that take cash on delivery. */
  cod?: boolean
  /** The chosen point. Keep it in your own state and set it in `onSelect`. */
  value: PickupPoint | null
  onSelect: (point: PickupPoint) => void
  /** Language of the texts and of the map. */
  locale?: string
  /** Other words, or another language. */
  texts?: Partial<PointPickerTexts>
}

type MapConfig = { api_key: string; env: string; script: string }
type FurgonetkaWindow = Window & {
  Furgonetka?: { Map: new (options: Record<string, unknown>) => { show: () => void } }
}

let mapScript: Promise<void> | null = null

/** Loaded on the first click, so nobody else sends anything to Furgonetka. */
function loadMap(src: string): Promise<void> {
  mapScript ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script")
    script.src = src
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => {
      mapScript = null
      script.remove()
      reject(new Error("The map script was not loaded"))
    }
    document.head.append(script)
  })
  return mapScript
}

async function get<T>(backendUrl: string, publishableKey: string, path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(new URL(`/store/furgonetka/${path}`, backendUrl), {
    headers: { "x-publishable-api-key": publishableKey },
    signal,
  })
  if (!response.ok) {
    throw new Error(`Furgonetka: ${response.status}`)
  }
  return response.json()
}

const query = (service: string, cod: boolean, q: string, limit: number) =>
  `points?${new URLSearchParams({ service, q, limit: String(limit), ...(cod ? { cod: "true" } : {}) })}`

const addressOf = ({ street, postcode, city }: PickupPoint) =>
  [street, [postcode, city].filter(Boolean).join(" ")].filter(Boolean).join(", ")

export function PointPicker({
  backendUrl,
  publishableKey,
  service,
  near = "",
  cod = false,
  value,
  onSelect,
  locale = "en",
  texts,
}: PointPickerProps) {
  const t = { ...TEXTS[locale.startsWith("pl") ? "pl" : "en"], ...texts }
  const id = useId()
  const [text, setText] = useState(near)
  const [found, setFound] = useState<{ filter: string; points: PickupPoint[] } | null>(null)
  const [problem, setProblem] = useState<"failed" | "mapFailed" | null>(null)
  const [map, setMap] = useState<MapConfig | null>(null)
  const search = text.trim()
  // Points of the carrier chosen before must not be offered while the new ones load.
  const filter = `${service} ${cod}`
  const points = found?.filter === filter ? found.points : null
  // The map answers late, so its answer counts only while the carrier is the same and nothing newer was chosen.
  const shown = useRef("")
  const choice = useRef(0)
  useEffect(() => {
    shown.current = filter
    return () => void (shown.current = "")
  }, [filter])
  const choose = (point: PickupPoint) => {
    choice.current++
    onSelect(point)
  }

  useEffect(() => {
    const request = new AbortController()
    // Without the map there is still the list, so an error here is not shown.
    get<{ map: MapConfig | null }>(backendUrl, publishableKey, "config", request.signal).then(
      (config) => setMap(config.map),
      () => undefined
    )
    return () => request.abort()
  }, [backendUrl, publishableKey])

  useEffect(() => {
    if (search.length < 2) {
      setFound(null)
      return
    }
    const request = new AbortController()
    const timer = setTimeout(() => {
      const path = query(service, cod, search, 10)
      get<{ points: PickupPoint[] }>(backendUrl, publishableKey, path, request.signal).then(
        ({ points }) => {
          setFound({ filter: `${service} ${cod}`, points })
          setProblem(null)
        },
        () => {
          if (!request.signal.aborted) {
            setFound(null)
            setProblem("failed")
          }
        }
      )
    }, 350)
    return () => {
      clearTimeout(timer)
      request.abort()
    }
  }, [search, service, cod, backendUrl, publishableKey])

  const openMap = async ({ api_key, env, script }: MapConfig) => {
    setProblem(null)
    try {
      await loadMap(script)
      const { Furgonetka } = window as FurgonetkaWindow
      new Furgonetka!.Map({
        apiKey: api_key,
        env,
        locale,
        courierServices: [service],
        ...(cod ? { pointTypesFilter: ["cod_only"] } : {}),
        ...(value ? { pointId: value.code } : {}),
        ...(search ? { city: search } : {}),
        callback: async ({ point }: { point: { code: string; name: string } }) => {
          // The map gives only a code and a name; the address comes from the list.
          const asked = ++choice.current
          const path = query(service, cod, point.code, 5)
          const list = await get<{ points: PickupPoint[] }>(backendUrl, publishableKey, path).catch(() => null)
          if (asked === choice.current && shown.current === filter) {
            choose(list?.points.find((entry) => entry.code === point.code) ?? { code: point.code, name: point.name })
          }
        },
      }).show()
    } catch {
      setProblem("mapFailed")
    }
  }

  // The chosen point stays in sight also when a new search doesn't find it.
  const outside = value && !points?.some((point) => point.code === value.code) ? value : null

  const row = (point: PickupPoint) => (
    <li key={point.code}>
      <label className="fg-points__point">
        <input
          type="radio"
          name={`${id}-point`}
          value={point.code}
          checked={value?.code === point.code}
          onChange={() => choose(point)}
        />
        <span className="fg-points__details">
          <strong>{point.name.includes(point.code) ? point.name : `${point.name} (${point.code})`}</strong>
          <span>{addressOf(point)}</span>
          {point.description && <span className="fg-points__note">{point.description}</span>}
        </span>
        {typeof point.distance === "number" && (
          <span className="fg-points__distance">
            {new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(point.distance)} km
          </span>
        )}
      </label>
    </li>
  )

  return (
    <div className="fg-points">
      <label className="fg-points__label" htmlFor={`${id}-search`}>
        {t.search}
      </label>
      <div className="fg-points__bar">
        <input
          id={`${id}-search`}
          className="fg-points__search"
          type="search"
          autoComplete="off"
          placeholder={t.hint}
          value={text}
          onChange={(event) => setText(event.target.value)}
          // Enter would send the whole checkout form.
          onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
        />
        {map && (
          <button type="button" className="fg-points__map" onClick={() => openMap(map)}>
            {t.map}
          </button>
        )}
      </div>
      <p className="fg-points__status" role="status">
        {problem ? t[problem] : points && !points.length ? t.empty : ""}
      </p>
      {outside && (
        <ul className="fg-points__list" aria-label={t.chosen}>
          {row(outside)}
        </ul>
      )}
      {Boolean(points?.length) && (
        <ul className="fg-points__list" aria-label={t.results}>
          {points!.map(row)}
        </ul>
      )}
    </div>
  )
}
