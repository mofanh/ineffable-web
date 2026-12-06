import { useCallback, useEffect, useRef, useState } from "react"
import { searchConversationHistory, type SidebarMatch } from "../api/conversation-sidebar"
import { normalizeAppError } from "@/lib/app/api-errors"

type Page = { key: string; matches: SidebarMatch[]; cursor: string | null; pending: boolean; error: string | null }
const empty = { matches: [], cursor: null, pending: false, error: null }

export function useSidebarSearch(token: string | null, session: string | null, query: string, archived: boolean, revision: number, includeArchived = false) {
  const key = JSON.stringify([session, query, archived, revision, includeArchived])
  const [page, setPage] = useState<Page>({ key: "", ...empty })
  const loader = useRef<{ key: string; load(): void } | null>(null)
  const enabled = !!token && (Array.from(query).length >= 2 || (archived && !query))
  useEffect(() => {
    if (!token || !enabled) return
    const controller = new AbortController()
    let matches: SidebarMatch[] = []
    let cursor: string | null = null
    let done = false
    let busy = false
    async function load() {
      if (busy || done || controller.signal.aborted) return
      busy = true
      setPage({ key, matches, cursor, pending: true, error: null })
      try {
        const result = await searchConversationHistory(token!, query, archived, cursor, controller.signal, includeArchived)
        if (controller.signal.aborted) return
        matches = [...matches, ...result.matches]
        cursor = result.next_cursor
        done = !cursor
        setPage({ key, matches, cursor, pending: false, error: null })
      } catch (error) {
        if (controller.signal.aborted) return
        const failure = normalizeAppError(error)
        if (["unauthorized", "forbidden", "not_found"].includes(failure.kind)) { matches = []; cursor = null }
        setPage({ key, matches, cursor, pending: false, error: failure.message })
      } finally { busy = false }
    }
    loader.current = { key, load }
    const timer = window.setTimeout(() => void load(), query ? 250 : 0)
    return () => { clearTimeout(timer); controller.abort(); loader.current = null }
  }, [enabled, token, key, query, archived, includeArchived])
  const load = useCallback(() => { if (loader.current?.key === key) loader.current.load() }, [key])
  return { ...(enabled && page.key === key ? page : { ...empty, pending: enabled }), load }
}
