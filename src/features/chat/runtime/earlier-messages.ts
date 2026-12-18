import type { ConversationMessagesResponse } from "../api/chat-api"
import { chatEntryIdentity, type ChatEntry } from "../gateway-chat-types"
import { mapConversationMessagesToEntries } from "../model/chat-history"
import { contextProcessOwner } from "../model/context-records"

// Bound one explicit navigation. Scroll prefetch and trajectory still fetch one
// page. No offset arithmetic: an older page can contain repeated input anchors.
const PAGE_BUDGET = 64
const BYTE_BUDGET = 32 * 1024 * 1024

export function foldedRows(viewport: HTMLElement | null) {
  const keys = new Set<string>()
  for (const group of viewport?.querySelectorAll('[data-chat-process-expanded="false"]') ?? []) {
    const row = group.closest<HTMLElement>('[data-chat-entry-role="assistant"]')
    if (row?.dataset.chatRowKey) keys.add(row.dataset.chatRowKey)
  }
  return keys
}

function insideFold(entries: ChatEntry[], known: Set<string>, folded: Set<string>) {
  let continuation = false
  for (const entry of entries) {
    const key = chatEntryIdentity(entry)
    if (entry.role === "assistant") {
      if (!folded.has(key)) return false
      continuation = true
    } else if (!known.has(key)) {
      const owner = entry.role === "system" && entry.contextRecord && contextProcessOwner(entry.contextRecord)
      if (!owner || !folded.has(owner)) return false
    }
  }
  return continuation
}

function precedingRow(entries: ChatEntry[], known: Set<string>) {
  let answer: string | undefined
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]
    const key = chatEntryIdentity(entry)
    if (known.has(key)) continue
    if (entry.role === "user") return key
    if (entry.role === "assistant") answer ??= key
  }
  return answer
}

type Page = ConversationMessagesResponse
type EarlierRead = {
  before: string
  loaded: ChatEntry[]
  folded?: () => Set<string>
  read: (cursor: string) => Promise<Page>
  current: () => boolean
  accept: (page: Page, entries: ChatEntry[], next: string | null, reveal?: string) => void
  progress: (count: number) => void
}

export async function readEarlierMessages({ before, loaded, folded, read, current, accept, progress }: EarlierRead) {
  const known = new Set(folded && loaded.map(chatEntryIdentity))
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
    accept(page, entries, next ?? null, folded && precedingRow(entries, known))
    bytes += page.page?.payload_bytes ?? 0
    count += page.messages.length
    if (!next || !folded || page.page?.oversized_unit || !insideFold(entries, known, folded())) return true
    progress(count)
    if (seen.size >= PAGE_BUDGET || bytes >= BYTE_BUDGET) return true
    cursor = next
  }
  return false
}
