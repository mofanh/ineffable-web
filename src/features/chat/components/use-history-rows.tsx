import * as React from "react"
import { useTranslation } from "react-i18next"
import { getConversationMessages, type ConversationMessageRecord } from "@/lib/api/api-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import type { HistoryRows, ProcessRange } from "../model/history-process"

const empty: HistoryRows = new Map()

type Chunk = { messages: ConversationMessageRecord[]; bytes: number }
type Chunks = Map<string, Chunk>
type ReadState = { token: string; key: string; revision: number; chunks: Chunks; failed: boolean }

async function loadRange(token: string, range: ProcessRange, signal: AbortSignal, budget: number) {
  const owns = captureAuthSession(token)
  const messages: ConversationMessageRecord[] = []
  let bytes = 0
  let before: string | null = "history-v1:" + JSON.stringify(range)
  let previous = range.from - 1
  while (before && owns() && !signal.aborted) {
    const page = await getConversationMessages(token, range.conversation, { before, signal })
    if (signal.aborted || !owns()) return
    bytes += page.page?.payload_bytes ?? 0
    if (!page.messages.length || bytes > budget) throw new Error("Invalid history range")
    for (const row of page.messages) {
      const seq = row.canonical_seq
      if (row.conversation_id !== range.conversation || !seq || seq <= previous || seq > range.through) {
        throw new Error("Invalid history sequence")
      }
      previous = seq
      messages.push(row)
    }
    before = page.page?.before ?? null
  }
  if (previous !== range.through) throw new Error("Incomplete history range")
  return { messages, bytes }
}

// Only keep the mounted, expanded ranges. Opening another group must not
// transfer previously read results again, even if the new group fails.
export function useHistoryRows(accessToken: string | null | undefined, ranges: ProcessRange[]) {
  const key = ranges.length && accessToken ? JSON.stringify(ranges) : ""
  const [revision, retry] = React.useReducer(n => n + 1, 0)
  const [result, setResult] = React.useState<ReadState>()
  const loaded = React.useRef<ReadState | undefined>(undefined)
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
        remaining -= previous.bytes
      }
    }
    const commit = (failed: boolean) => {
      if (!current()) return
      loaded.current = { token: accessToken, key, revision, chunks: new Map(chunks), failed }
      setResult(loaded.current)
    }
    async function read(token: string) {
      for (const range of requested) {
        const id = JSON.stringify(range)
        if (chunks.has(id)) continue
        const chunk = await loadRange(token, range, controller.signal, remaining)
        if (!chunk || !current()) return
        remaining -= chunk.bytes
        chunks.set(id, chunk)
      }
      commit(false)
    }
    void read(accessToken).catch(() => commit(true))
    return () => controller.abort()
  }, [accessToken, key, revision])
  const current = result?.key === key && result.token === accessToken && result.revision === revision ? result : null
  const rows = React.useMemo(() => {
    if (!result || result.token !== accessToken || !key) return empty
    const byMarker = new Map<string, ConversationMessageRecord[]>()
    for (const range of JSON.parse(key) as ProcessRange[]) {
      const chunk = result.chunks.get(JSON.stringify(range))
      if (!chunk) continue
      const records = byMarker.get(range.marker) ?? []
      for (const row of chunk.messages) records.push(row)
      byMarker.set(range.marker, records)
    }
    return byMarker
  }, [key, accessToken, result])
  return { rows, loading: Boolean(key && !current), error: !!current?.failed, retry }
}

export function HistoryReadStatus({ read }: { read: ReturnType<typeof useHistoryRows> }) {
  const { t } = useTranslation()
  if (read.error) return <div role="alert">{t("common.loadFailed")} <button type="button"
    className="underline" onClick={read.retry}>{t("common.retry")}</button></div>
  return read.loading ? <div role="status" className="text-muted-foreground">{t("common.loading")}</div> : null
}
