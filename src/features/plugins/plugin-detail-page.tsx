import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { useTranslation } from "react-i18next"
import { useLocation, useNavigate } from "react-router-dom"
import { ArrowLeft } from "lucide-react"
import { AppPage, DataState } from "@/components/app"
import { Button } from "@/components/ui/button"
import { PluginArtwork, type PluginEntry } from "./plugin-catalog-row"
import { detailPath, officialPath } from "./packages/api"

const filters = ["all", "builtin", "installed", "available", "source"] as const
type ListPosition = { key: string; query: string; filter: string; top: number }

function readPosition(storageKey: string, key: unknown) {
  if (typeof key !== "string") return
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) ?? "null")
    if (value?.key === key && typeof value.query === "string" && filters.includes(value.filter) &&
      Number.isFinite(value.top)) return value as ListPosition
  } catch { /* The list also survives navigation in memory. */ }
}

// Keep one return position per login in this tab. A copied detail URL always
// returns to the catalog, never to an unrelated browser history entry.
export function usePluginNavigation(session: string, selected: string | null, loading: boolean, discover: boolean) {
  const location = useLocation()
  const navigate = useNavigate()
  const back = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const key = "ineffable.plugins.return." + session
  const parent = location.state?.fromPluginList
  const [position] = useState(() => readPosition(key, selected === null ? location.key : parent))
  const saved = useRef(position)
  const [query, setQuery] = useState(position?.query ?? "")
  const [choice, setFilter] = useState(position?.filter ?? "all")
  const filter = discover && (choice === "builtin" || choice === "source") ? "all" : choice
  const previous = useRef<string | null>(null)
  const term = query.trim().toLocaleLowerCase()

  function remember(link: HTMLElement) {
    const top = link.closest('[data-slot="app-page-scroll"]')?.scrollTop ?? 0
    saved.current = { key: location.key, query, filter, top }
    try { sessionStorage.setItem(key, JSON.stringify(saved.current)) } catch { /* optional */ }
  }
  function installed(id: string) {
    if (selected === null && search.current) remember(search.current)
    void navigate(detailPath(id), {
      replace: selected !== null,
      state: { fromPluginList: selected === null ? location.key : parent },
    })
  }
  function goBack() {
    if (typeof parent === "string" && parent === saved.current?.key) void navigate(-1)
    else void navigate(discover ? officialPath : "/plugins", { replace: true })
  }
  useLayoutEffect(() => {
    if (selected !== null) {
      if (previous.current === selected) return
      previous.current = selected
      const scroll = back.current?.closest('[data-slot="app-page-scroll"]')
      if (scroll) scroll.scrollTop = 0
      back.current?.focus({ preventScroll: true })
      return
    }
    if (loading || previous.current === null || !search.current) return
    const scroll = search.current.closest('[data-slot="app-page-scroll"]')
    const links = scroll?.querySelectorAll<HTMLAnchorElement>("[data-plugin-link]")
    const original = discover ? previous.current.replace(/^package:/, "official:") : previous.current
    const link = Array.from(links ?? []).find(item => item.dataset.pluginLink === original)
    previous.current = null
    if (scroll) scroll.scrollTop = saved.current?.key === location.key ? saved.current.top : 0
    if (document.activeElement === document.body) {
      const target = link ?? search.current
      target.focus({ preventScroll: true })
      if (scroll) {
        const { top, bottom } = target.getBoundingClientRect()
        const bounds = scroll.getBoundingClientRect()
        if (top < bounds.top || bottom > bounds.bottom) target.scrollIntoView({ block: "nearest" })
      }
    }
  }, [selected, location.key, loading, discover])

  return {
    back, goBack, installed, search, query, setQuery, filter, setFilter,
    filters: discover ? filters.filter(item => item !== "builtin" && item !== "source") : filters,
    row: { listKey: location.key, remember },
    matches(entry: PluginEntry) {
      return (filter === "all" || filter === entry.kind || (filter === "builtin" && !!entry.attributes?.["data-host-package"])) &&
        (!term || [entry.title, entry.description, entry.id, ...(entry.keywords ?? [])]
          .some(value => value.toLocaleLowerCase().includes(term)))
    },
  }
}

export function PluginDetailPage({ entry, back, goBack, loading, error, children }: {
  entry?: PluginEntry
  back: RefObject<HTMLButtonElement | null>
  goBack: () => void
  loading: boolean
  error?: ReactNode
  children?: ReactNode
}) {
  const { t } = useTranslation()
  return <AppPage contentClassName="max-w-5xl" title={entry?.title ?? t("workbenchPlugins.details")}
    description={entry?.detail.description ?? entry?.description}
    breadcrumbs={<div className="space-y-4">
      <Button ref={back} variant="ghost" className="-ms-2 px-2 text-muted-foreground max-md:min-h-11" onClick={goBack}>
        <ArrowLeft />{t("builtin.back")}
      </Button>
      {entry && <div className="flex min-w-0 flex-wrap items-center gap-3" data-plugin-detail={entry.id}>
        <PluginArtwork icon={entry.icon} />
        {entry.version && <span className="rounded-md bg-muted px-2 py-1 text-xs wrap-anywhere text-muted-foreground">{entry.version}</span>}
        <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-3.5 max-md:[&>[role=switch]]:after:-inset-y-3.5 max-md:[&>button:not([role=switch])]:min-h-11">
          {entry.detail.actions && <div className="flex min-w-0 flex-wrap gap-2 max-md:[&>button]:min-h-11">
            {entry.detail.actions}
          </div>}
          {entry.action}
        </div>
      </div>}
    </div>}>
    {error}
    {entry ? <div className="max-w-2xl space-y-6">
      {entry.status && <p role="status" className="text-sm wrap-anywhere">{entry.status}</p>}
      {entry.detail.content}
    </div> : !error && <DataState state={loading ? "loading" : "success"} empty emptyTitle={t("pluginHub.unavailable")}>{null}</DataState>}
    {children}
  </AppPage>
}
