import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const {
  getLiveRunResumeCursor,
  getConversationRunLifecycle,
  getConversationRuntimeStatus,
} = await import("../src/features/chat/model/conversation-runtime-status.ts")
const {
  commitConversationSelection,
  reconcileConversationSelection,
  shouldApplyConversationListRefresh,
} = await import("../src/features/chat/model/conversation-selection.ts")
const {
  shouldApplyConversationProjection,
} = await import("../src/features/chat/model/conversation-projection.ts")

function conversation(id, run) {
  return {
    id,
    created_by: "user",
    title: id,
    visibility: "private",
    status: "active",
    current_run_id: run?.id ?? null,
    current_run: run,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  }
}

function run(id, status, isLive) {
  return {
    id,
    status,
    execution_epoch: 2,
    is_streaming: status === "streaming",
    is_live: isLive,
  }
}

assert.equal(
  reconcileConversationSelection({
    currentConversationId: null,
    availableConversationIds: ["conversation-a"],
    preserveNewConversationDraft: true,
  }),
  null,
  "a background list refresh must not replace an explicit new-conversation draft",
)
assert.equal(
  reconcileConversationSelection({
    currentConversationId: null,
    availableConversationIds: ["conversation-a"],
    preserveNewConversationDraft: false,
  }),
  "conversation-a",
  "initial hydration may select the latest available conversation",
)
assert.equal(
  reconcileConversationSelection({
    currentConversationId: "conversation-b",
    availableConversationIds: ["conversation-a"],
    preserveNewConversationDraft: false,
  }),
  "conversation-a",
  "an unavailable persisted conversation should fall back to an available one",
)
assert.equal(
  shouldApplyConversationListRefresh({
    requestId: 1,
    latestRequestId: 1,
    selectionVersionAtRequest: 3,
    currentSelectionVersion: 4,
  }),
  false,
  "a list response started before entering a new draft must be discarded",
)
assert.equal(
  shouldApplyConversationListRefresh({
    requestId: 1,
    latestRequestId: 2,
    selectionVersionAtRequest: 4,
    currentSelectionVersion: 4,
  }),
  false,
  "an older list response must not overwrite a newer refresh",
)
assert.equal(
  shouldApplyConversationListRefresh({
    requestId: 2,
    latestRequestId: 2,
    selectionVersionAtRequest: 4,
    currentSelectionVersion: 4,
  }),
  true,
)

assert.equal(
  shouldApplyConversationProjection({
    conversationId: "old",
    selectedConversationId: "new",
    requestId: 1,
    latestRequestId: 2,
  }),
  false,
  "a late response from the previous conversation must not replace the new transcript",
)
assert.equal(
  shouldApplyConversationProjection({
    conversationId: "new",
    selectedConversationId: "new",
    requestId: 1,
    latestRequestId: 2,
  }),
  false,
  "an older request for the same conversation must not replace a newer response",
)
assert.equal(
  shouldApplyConversationProjection({
    conversationId: "new",
    selectedConversationId: "new",
    requestId: 2,
    latestRequestId: 2,
  }),
  true,
)

const active = conversation("conversation-a", run("run-a", "streaming", true))
const awaiting = conversation(
  "conversation-b",
  run("run-b", "awaiting_human", false)
)
const failed = conversation("conversation-c", run("run-c", "failed", false))
const suspended = conversation(
  "conversation-d",
  run("run-d", "suspended", false)
)

assert.equal(getConversationRunLifecycle(active), "active")
assert.equal(getConversationRuntimeStatus(active, false), "running")
assert.equal(getConversationRuntimeStatus(awaiting, false), "awaiting_human")
assert.equal(getConversationRuntimeStatus(failed, false), "failed")
assert.equal(getConversationRunLifecycle(suspended), "suspended")
assert.equal(getConversationRuntimeStatus(suspended, false), "suspended")

for (const [state, unread] of [["completed", "completed_unread"], ["failed", "failed"]]) {
  const terminal = conversation("A", run("run-a", state, false))
  assert.equal(getConversationRuntimeStatus(terminal), unread)
  assert.equal(getConversationRuntimeStatus({ ...terminal, read_run_id: "run-a", read_execution_epoch: 2 }), null)
  assert.equal(getConversationRuntimeStatus({ ...terminal, read_run_id: "run-a", read_execution_epoch: 1 }), unread)
  assert.equal(getConversationRuntimeStatus({ ...terminal, read_run_id: "previous", read_execution_epoch: 2 }), unread)
  assert.equal(getConversationRuntimeStatus({ ...terminal, status: "archived" }), null)
}
// A refreshed page can cover less than a persisted transport cursor.
assert.deepEqual(getLiveRunResumeCursor("run-a", 0), { runId: "run-a", afterSeq: 0 })
assert.deepEqual(getLiveRunResumeCursor("run-a", 12), { runId: "run-a", afterSeq: 12 })
assert.deepEqual(getLiveRunResumeCursor("run-a", null), { runId: "run-a", afterSeq: 0 })
assert.equal(getLiveRunResumeCursor(null, 12), null)

const selectionRef = { current: "conversation-old" }
let selectedConversationId = "conversation-old"
let refObservedBySelector = null
commitConversationSelection(
  selectionRef,
  (conversationId) => {
    refObservedBySelector = selectionRef.current
    selectedConversationId = conversationId
  },
  null
)
assert.equal(selectionRef.current, null)
assert.equal(refObservedBySelector, null)
assert.equal(selectedConversationId, null)

commitConversationSelection(
  selectionRef,
  (conversationId) => {
    refObservedBySelector = selectionRef.current
    selectedConversationId = conversationId
  },
  "conversation-new"
)
assert.equal(selectionRef.current, "conversation-new")
assert.equal(refObservedBySelector, "conversation-new")
assert.equal(selectedConversationId, "conversation-new")

const sidebarSource = readFileSync(
  new URL(
    "../src/features/chat/gateway-chat-sidebar.tsx",
    import.meta.url
  ),
  "utf8"
)
assert.match(sidebarSource, /selectConversationTarget\(null\)/)
assert.match(
  sidebarSource,
  /selectConversationTarget\(targetConversationId, true\)/
)
assert.match(
  sidebarSource,
  /onSelectConversation=\{\(id\)\s*=>\s*\{\s*selectConversationTarget\(id\)/
)
assert.doesNotMatch(
  sidebarSource,
  /onSelectConversation=\{selectConversation\}/
)

console.log("conversation runtime status checks passed")
