import { useSyncExternalStore } from "react"
import { saveSidebarAction, type SidebarAction } from "../src/features/chat/api/conversation-sidebar"
const run = { id: "refresh-run", status: "streaming", is_streaming: true, is_live: true, execution_epoch: 1, accepts_guided_input: true }
export const conversation = { read_run_id: null as string | null, read_execution_epoch: null as number | null, id: "refresh-conversation", title: "Refresh test", current_run_id: run.id, current_run: run }
let pollingList = false
const fixture = window as typeof window & { fixtureRefreshCount: number; fixtureRefreshIdentity: string }
// A counter belongs to one module instance in one document. A reload must not
// masquerade as the old observer becoming idle (or coincidentally reaching its count).
fixture.fixtureRefreshIdentity = crypto.randomUUID()
fixture.fixtureRefreshCount = 0
const publish = () => listeners.forEach(listener => listener())
const select = (id: string | null) => { session = { ...session, currentConversationId: id }; publish() }
const receipts = new Map<string, Pick<typeof conversation, "read_run_id" | "read_execution_epoch">>()
const applyReceipts = (items: typeof conversation[]) => items.map(item => ({ ...item, ...receipts.get(item.id) }))
const updateSidebar = async (id: string, action: SidebarAction) => {
  await saveSidebarAction("fixture", id, action)
  if (action.action !== "read") return
  receipts.set(id, { read_run_id: action.run_id, read_execution_epoch: action.execution_epoch })
  session = { ...session, conversations: applyReceipts(session.conversations) }
  publish()
}
const refresh = async () => {
  fixture.fixtureRefreshCount++
  if (!pollingList) return
  const { items } = await (await fetch("/gateway/conversations/list")).json()
  session = { ...session, conversations: applyReceipts(items) }
  publish()
}
const directoryMoves = new Map<string, { target: string | null; phase: "moving" | "unconfirmed" }>()
let session = {
  accessToken: "fixture", currentWorkspace: null, workspaces: [], workingDirectories: [], conversations: [conversation],
  directoryMoves, directoryBlocked: (id: string | null) => !!id && directoryMoves.has(id),
  currentConversationId: conversation.id as string | null, refreshConversations: refresh,
  getConversationSelectionIdentity: () => ({sessionId: undefined, version: 0}),
  updateSidebar, createConversation: async () => conversation, selectConversation: select, renameConversation: async () => {},
}
const listeners = new Set<() => void>()
window.addEventListener("fixture:select", event => {
  select((event as CustomEvent<string | null>).detail)
})
window.addEventListener("fixture:conversations", event => {
  session = { ...session, conversations: applyReceipts((event as CustomEvent<typeof conversation[]>).detail) }
  publish()
})
window.addEventListener("fixture:poll-list", () => { pollingList = true })
export { useAppSession as useAuthSession, useAppSession as useConversationSession }
export function useAppSession() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => session)
}
