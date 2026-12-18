import type { ConversationMessagesResponse } from "../api/chat-api"
import { chatEntryIdentity, type ChatEntry } from "../gateway-chat-types"
import { mapConversationMessagesToEntries } from "../model/chat-history"

// Bound one explicit navigation. Scroll prefetch and trajectory still fetch one
// page. No offset arithmetic: an older page can contain repeated input anchors.
const PAGE_BUDGET = 64
const BYTE_BUDGET = 32 * 1024 * 1024

export function foldedRows(viewport: HTMLElement | null) {
  const folded = new Map<string, number>()
  for (const group of viewport?.querySelectorAll<HTMLElement>('[data-chat-process-expanded="false"]') ?? []) {
    const row = group.closest<HTMLElement>('[data-chat-entry-role="assistant"]')
    if (row?.dataset.chatRowKey) folded.set(row.dataset.chatRowKey, Number(group.dataset.chatProcessVisibleCount))
  }
  return folded
}

export function precedingRow(rows: ChatEntry[], previous: ChatEntry[]) {
  const known = new Set(previous.map(chatEntryIdentity))
  let answer: string | undefined
  let other: string | undefined
  for (let index = rows.length - 1; index >= 0; index--) {
    const entry = rows[index]
    const key = chatEntryIdentity(entry)
    if (known.has(key)) continue
    if (entry.role === "user") return key
    if (entry.role === "assistant") answer ??= key
    other ??= key
  }
  return answer ?? other
}

type Snapshot = { rows: ChatEntry[]; folded: Map<string, number> }
type Page = ConversationMessagesResponse
type EarlierRead = {
  before: string
  snapshot?: () => Snapshot
  read: (cursor: string) => Promise<Page>
  current: () => boolean
  accept: (page: Page, entries: ChatEntry[], next: string | null) => void
  reveal: (key: string) => void
  progress: (count: number) => void
}

export async function readEarlierMessages({ before, snapshot, read, current, accept, reveal, progress }: EarlierRead) {
  const seen = new Set<string>()
  let cursor = before
  let bytes = 0
  let count = 0
  while (current()) {
    seen.add(cursor)
    const page = await read(cursor)
    if (!current()) return false
    const next = page.page?.has_older ? page.page.before : null
    if (page.page?.has_older && (!next || seen.has(next))) throw new Error("Invalid conversation history cursor")
    const entries = mapConversationMessagesToEntries(page.messages, page.context_records, page.context_record_cursor)
    const previous = snapshot?.()
    accept(page, entries, next ?? null)
    if (!current()) return false
    if (!previous || !snapshot) return true
    // Inspect the same projection the reader sees. Report inputs, context and
    // approvals can merge into an existing row, even across page boundaries.
    const now = snapshot()
    const target = precedingRow(now.rows, previous.rows)
    if (target) {
      reveal(target)
      return true
    }
    if (!next || page.page?.oversized_unit || !previous.folded.size) return true
    for (const [key, size] of previous.folded) {
      // Extra visible content (e.g. a pending operation) ends the search.
      if (!now.folded.has(key) || now.folded.get(key)! > size) return true
    }
    const sections = new Set<string>()
    for (const row of now.rows) {
      if (row.role !== "assistant" || !now.folded.has(chatEntryIdentity(row))) continue
      for (const part of row.reportTurn ?? [row]) {
        if (part.role === "assistant") sections.add(chatEntryIdentity(part))
      }
    }
    if (!entries.some(entry => entry.role === "assistant" && sections.has(chatEntryIdentity(entry)))) return true
    bytes += page.page?.payload_bytes ?? 0
    count += page.messages.length
    progress(count)
    if (seen.size >= PAGE_BUDGET || bytes >= BYTE_BUDGET) return true
    cursor = next
  }
  return false
}
