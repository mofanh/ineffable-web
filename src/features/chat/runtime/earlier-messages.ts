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

// A report arriving on an earlier page can change the outer DOM key. The
// trailing assistant section still owns the same process disclosure.
function rowIdentity(entry: ChatEntry) {
  const tail = entry.role === "assistant" && entry.reportTurn?.at(-1)
  return chatEntryIdentity(tail && tail.role === "assistant" ? tail : entry)
}

export function precedingRow(rows: ChatEntry[], previous: ChatEntry[]) {
  const known = new Set(previous.map(rowIdentity))
  let answer: string | undefined
  let other: string | undefined
  for (let index = rows.length - 1; index >= 0; index--) {
    const entry = rows[index]
    const key = chatEntryIdentity(entry)
    if (known.has(rowIdentity(entry))) continue
    if (entry.role === "user") return key
    if (entry.role === "assistant") answer ??= key
    other ??= key
  }
  return answer ?? other
}

type Snapshot = { rows: ChatEntry[]; folded: Map<string, number> }

function stillFolded(entries: ChatEntry[], previous: Snapshot, now: Snapshot) {
  const remaining = new Map<string, number>()
  for (const row of previous.rows) {
    const count = previous.folded.get(chatEntryIdentity(row))
    if (count !== undefined) remaining.set(rowIdentity(row), count)
  }
  const sections = new Set<string>()
  const reports = new Set<string>()
  for (const row of now.rows) {
    if (row.role !== "assistant") continue
    const identity = rowIdentity(row)
    const size = remaining.get(identity)
    if (size === undefined) continue
    const visible = now.folded.get(chatEntryIdentity(row))
    if (visible === undefined || visible > size) return false
    remaining.delete(identity)
    for (const part of row.reportTurn ?? [row]) {
      if (part.role === "assistant") sections.add(chatEntryIdentity(part))
      else reports.add(part.id)
    }
  }
  return !remaining.size && entries.some(entry =>
    entry.role === "assistant" ? sections.has(chatEntryIdentity(entry)) :
      entry.role === "user" && reports.has(entry.id))
}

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
    if (cursor.startsWith("history-v1:") || !next || page.page?.oversized_unit || !previous.folded.size || !stillFolded(entries, previous, now)) return true
    bytes += page.page?.payload_bytes ?? 0
    count += page.messages.length
    progress(count)
    if (seen.size >= PAGE_BUDGET || bytes >= BYTE_BUDGET) return true
    cursor = next
  }
  return false
}
