import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { DataState } from "@/components/app"
import { Button } from "@/components/ui/button"
import { useAuthSession } from "@/features/auth/app-session"
import { requestApiJson } from "@/lib/api/base-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { workbenchPluginsPath, type WorkbenchPluginView } from "./workbench-plugin-api"

type ActivityRow = { id: string; title: string; status: string; result?: string }
type ActivityPage = { items: ActivityRow[]; next: number | null }

export function WorkbenchPluginDocument({ view, conversation, label, onChild, onRevoked }: {
  view: WorkbenchPluginView
  conversation: string
  label: string
  onChild?: (id: string) => void
  onRevoked?: () => void
}) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const [pages, setPages] = useState<number[]>([])
  const [focus, setFocus] = useState<string>()
  const offset = pages.at(-1) ?? 0
  const query = new URLSearchParams({ conversation_id: conversation, revision: view.revision, offset: String(focus ? 0 : offset) })
  if (focus) query.set("focus", focus)
  const path = `${workbenchPluginsPath}/${encodeURIComponent(view.pluginId)}/views/${encodeURIComponent(view.id)}?${query}`
  const data = useApiResource({
    enabled: !!accessToken,
    cacheKey: ["workbench-plugin-view", currentSessionId, conversation, view.key, view.revision, offset, focus],
    staleTime: 0,
    load: useCallback(() => requestApiJson<ActivityPage>(path, {
      accessToken, expectedSessionId: currentSessionId ?? undefined,
    }), [accessToken, currentSessionId, path]),
  })
  const status = data.error?.status
  useEffect(() => {
    if (status === 404) onRevoked?.()
  }, [onRevoked, status])
  useEffect(() => {
    if (!data.data || status === 404 || data.isRefreshing) return
    const timer = setTimeout(data.reload, 5000)
    return () => clearTimeout(timer)
  }, [data.data, data.isRefreshing, data.reload, status])

  if (status === 404) return null
  return <div className="mx-auto max-w-3xl space-y-4 px-4 py-4" data-workbench-plugin-view={view.key}>
    <h2 className="text-base font-medium">{label}</h2>
    <DataState state={data.state} error={data.error} onRetry={data.reload}>
      {focus && <Button type="button" size="sm" variant="ghost" onClick={() => setFocus(undefined)}>{t("workbenchPlugins.back")}</Button>}
      {data.data?.items.length === 0 && <p role="status" className="text-sm text-muted-foreground">{t("sessionPanel.empty")}</p>}
      <ul className="divide-y">
        {data.data?.items.map(row => <li key={row.id} className="space-y-1 px-2 py-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 break-words text-sm font-medium">{row.title}</div>
            <div className="text-xs text-muted-foreground">{row.status}</div>
          </div>
          {focus ? <p className="whitespace-pre-wrap break-words text-sm">{row.result || t("sessionPanel.pending")}</p>
            : <Button type="button" size="sm" variant="ghost" onClick={() => {
              if (view.source === "subagents" && onChild) onChild(row.id)
              else setFocus(row.id)
            }}>{t("workbenchPlugins.details")}</Button>}
        </li>)}
      </ul>
      {!focus && <div className="flex gap-2">
        {pages.length > 0 && <Button type="button" size="sm" variant="outline"
          onClick={() => setPages(pages.slice(0, -1))}>{t("workbenchPlugins.previous")}</Button>}
        {data.data?.next != null && <Button type="button" size="sm" variant="outline"
          onClick={() => setPages([...pages, data.data!.next!])}>{t("workbenchPlugins.next")}</Button>}
      </div>}
    </DataState>
  </div>
}
