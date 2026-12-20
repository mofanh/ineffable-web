import * as React from "react"
import { useTranslation } from "react-i18next"
import { getConversationMessages, type ConversationMessageRecord } from "@/lib/api/api-client"
import { ApiRequestError } from "@/lib/app/api-errors"
import { captureAuthSession, getCurrentAuthSessionId } from "@/lib/api/auth-session-runtime"
import type { HistoryRows, ProcessRange } from "../model/history-process"

const empty: HistoryRows = new Map()

type Chunk = { messages: ConversationMessageRecord[]; before?: string | null }
type Chunks = Map<string, Chunk>
type ReadState = { token: string; key: string; revision: number; chunks: Chunks; failed: boolean; more: boolean }

// Only keep the mounted, expanded ranges. Opening another group must not
// transfer previously read results again, even if the new group fails.
export function useHistoryRows(accessToken: string | null | undefined, ranges: ProcessRange[]) {
  const key = ranges.length && accessToken ? JSON.stringify(ranges) : ""
  const [revision, retry] = React.useReducer(n => n + 1, 0)
  const [result, setResult] = React.useState<ReadState>()
  const loaded = React.useRef<ReadState | undefined>(undefined)
  if (result && (!key || result.token !== accessToken)) setResult(undefined)
  React.useEffect(() => {
    const last = loaded.current
    loaded.current = undefined
    if (!accessToken || !key) return
    const controller = new AbortController()
    const owns = captureAuthSession(accessToken)
    const current = () => !controller.signal.aborted && owns()
    const requested: ProcessRange[] = JSON.parse(key)
    const chunks: Chunks = new Map()
    let remaining = 32 * 1024 * 1024
    for (const range of requested) {
      const id = JSON.stringify(range)
      const previous = last?.token === accessToken && last.chunks.get(id)
      if (previous) {
        chunks.set(id, previous)
      }
    }
    const commit = (failed: boolean, more = false) => {
      if (!current()) return
      loaded.current = { token: accessToken, key, revision, chunks: new Map(chunks), failed, more }
      setResult(loaded.current)
    }
    const conversation = requested[0].conversation
    const session = getCurrentAuthSessionId()
    const denied = (event: Event) => {
      const scope = (event as CustomEvent).detail
      if (scope?.session !== session || scope?.conversation !== conversation) return
      controller.abort()
      chunks.clear()
      loaded.current = undefined
      setResult({ token: accessToken, key, revision, chunks: new Map(), failed: true, more: false })
    }
    window.addEventListener("ineffable:conversation-denied", denied)
    async function read(token: string) {
      for (const range of requested) {
        const id = JSON.stringify(range)
        const saved = chunks.get(id)
        if (saved && !saved.before) continue
        if (range.conversation !== conversation) throw new Error("Mixed history scopes")
        const messages = saved?.messages.slice() ?? []
        let before: string | null = saved?.before ?? "history-v1:" + id
        let previous = messages.at(-1)?.canonical_seq ?? range.from - 1
        while (before && current()) {
          // Continue from the first unread page on retry or explicit load-more.
          // Keep partial protocol batches out of the renderer.
          if (remaining <= 0) return commit(false, true)
          const page = await getConversationMessages(token, conversation, { before, signal: controller.signal })
          if (!current()) return
          remaining -= page.page?.payload_bytes || JSON.stringify(page.messages).length
          if (!page.messages.length) throw new Error("Empty history range")
          const offset = messages.length
          for (const row of page.messages) {
            const seq = row.canonical_seq
            if (row.conversation_id !== conversation || !seq || seq <= previous || seq > range.through) {
              messages.length = offset
              throw new Error("Invalid history sequence")
            }
            previous = seq
            messages.push(row)
          }
          before = page.page?.before ?? null
          if (!before && previous !== range.through) {
            messages.length = offset
            throw new Error("Incomplete history range")
          }
          chunks.set(id, { messages, before })
        }
      }
      commit(false)
    }
    void read(accessToken).catch(error => {
      if (!current()) return
      if (error instanceof ApiRequestError && [401, 403, 404].includes(error.status ?? 0)) {
        window.dispatchEvent(new CustomEvent("ineffable:conversation-denied", { detail: { session, conversation } }))
      } else commit(true)
    })
    return () => {
      controller.abort()
      window.removeEventListener("ineffable:conversation-denied", denied)
    }
  }, [accessToken, key, revision])
  const current = result?.key === key && result.token === accessToken && result.revision === revision ? result : null
  const rows = React.useMemo(() => {
    if (!result || result.token !== accessToken || !key) return empty
    const byMarker = new Map<string, ConversationMessageRecord[]>()
    for (const range of JSON.parse(key) as ProcessRange[]) {
      const chunk = result.chunks.get(JSON.stringify(range))
      if (!chunk || chunk.before) continue
      const records = byMarker.get(range.marker) ?? []
      for (const row of chunk.messages) records.push(row)
      byMarker.set(range.marker, records)
    }
    return byMarker
  }, [key, accessToken, result])
  return { rows, loading: Boolean(key && !current), error: !!current?.failed, more: !!current?.more, retry }
}

export function HistoryReadStatus({ read }: { read: ReturnType<typeof useHistoryRows> }) {
  const { t } = useTranslation()
  if (read.more) return <button type="button" className="underline" onClick={read.retry}>{t("common.loadMore")}</button>
  if (read.error) return <div role="alert">{t("common.loadFailed")} <button type="button"
    className="underline" onClick={read.retry}>{t("common.retry")}</button></div>
  return read.loading ? <div role="status" className="text-muted-foreground">{t("common.loading")}</div> : null
}
