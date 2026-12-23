import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import ts from "typescript"
import { ConversationPageLoader } from "../src/features/chat/model/conversation-page-loader.ts"
import { terminalPageKey, terminalRunKey } from "../src/features/chat/model/use-sidebar-read-receipt.ts"
const finishedRun = { id: "run-b", execution_epoch: 2, status: "failed", lifecycle_seq: 31 }
const detailB = { id: "room", current_run: finishedRun }
const pageB = { next_seq: 31, messages: [{ conversation_id: "room", run_id: "run-b", role: "user" }] }
assert.equal(terminalPageKey(detailB, { ...pageB, next_seq: 30 }, null), null, "the message page predates the terminal event")
assert.equal(terminalPageKey(detailB, { ...pageB, messages: [{ ...pageB.messages[0], run_id: "run-a" }] }, null), null, "another run's visible row cannot acknowledge this run")
assert.equal(terminalPageKey(detailB, pageB, null), "room/run-b/2")
const legacy = { id: "room", current_run: { ...finishedRun, lifecycle_seq: null } }
assert.equal(terminalPageKey(legacy, pageB, null), null)
assert.equal(terminalPageKey(legacy, pageB, "room/run-b/1"), null)
assert.equal(terminalPageKey(legacy, pageB, "room/run-b/2"), "room/run-b/2")
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }
const loader = new ConversationPageLoader()
let calls = 0
let gate = deferred()
const read = () => { calls++; return gate.promise }
const a = loader.load("user/a", read), b = loader.load("user/a", read)
assert.equal(calls, 1)
const fresh = loader.load("user/a", read, true)
assert.equal(calls, 1)
const oldGate = gate; gate = deferred(); oldGate.resolve("old")
assert.equal(await a, "old"); assert.equal(await b, "old")
await Promise.resolve(); assert.equal(calls, 2)
gate.resolve("canonical"); assert.equal(await fresh, "canonical")
assert.equal(await loader.load("user/a", async () => "new"), "new")
await assert.rejects(loader.load("user/a", async () => { throw Error("network") }))
assert.equal(await loader.load("user/a", async () => "retry"), "retry")
const held = deferred(); const one = loader.load("user/a", () => held.promise)
assert.equal(await loader.load("other-user/a", async () => "other"), "other")
assert.equal(await loader.load("user/b", async () => "b"), "b"); held.resolve("a"); await one

// Invoke the production callbacks: initial hydration and page-active catchup overlap.
const source = readFileSync(new URL("../src/features/chat/gateway-chat-sidebar.tsx", import.meta.url), "utf8")
const ast = ts.createSourceFile("sidebar.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
function callback(name, scope) {
  let expression
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name) expression = node.initializer.arguments[0].getText(ast)
    ts.forEachChild(node, visit)
  }
  visit(ast); assert.ok(expression, name)
  const code = ts.transpile(`const callback = ${expression}`, { target: ts.ScriptTarget.ES2022 })
  return new Function("scope", `with(scope) { ${code}; return callback }`)(scope)
}
let messages = 0, details = 0
const scope = {
  terminalRunKey, runtimeStoreRef: { current: { getRunProjection: () => ({ getRun: () => null }) } },
  accessToken: "fixture", currentConversationIdRef: { current: "a" }, messageProjectionRequestRef: { current: 0 },
  capabilityExposureSaveRevisionRef: { current: 0 }, sendViewRef: { current: { generation: 0 } },
  capabilityExposurePendingSavesRef: { current: new Map() },
  setIsLoadingMessages() {}, CONVERSATION_MESSAGES_PAGE_LIMIT: 40,
  latestPageLoader: new ConversationPageLoader(),
  getConversationMessages: () => { messages++; return new Promise(() => {}) },
  getConversation: () => { details++; return new Promise(() => {}) },
  catchupInFlightRef: { current: false }, activeStreamConversationIdRef: { current: null },
  streamStatusRef: { current: "idle" }, conversationSeqRef: { current: new Map() }, hydratedConversationIdRef: { current: null },
  i18n: { t: key => key },
  reportChatError(error) { throw error },
}
scope.syncLatestConversationMessagesPage = callback("syncLatestConversationMessagesPage", scope)
void scope.syncLatestConversationMessagesPage("a", null, "coalesce")
void callback("syncConversationIfBehind", scope)("a")
assert.deepEqual({ messages, details }, { messages: 1, details: 1 })

// A handoff barrier must own the snapshot used by later ordinary projections.
const beforeTerminal = deferred(), afterTerminal = deferred()
let pageReads = 0, visibleEntries = [{ id: "old" }]
const hydratedRuns = [], retryPages = []
const projectionScope = {
  ...scope, latestPageLoader: new ConversationPageLoader(),
  messageProjectionRequestRef: { current: 0 },
  historyFailureNotifiedRef: { current: null },
  getConversationMessages: () => (++pageReads === 1 ? beforeTerminal.promise : afterTerminal.promise),
  getConversation: async () => ({ id: "a", current_run: { id: "run", status: "completed", execution_epoch: pageReads, lifecycle_seq: pageReads } }),
  notifyWorkspaceOutputMessages() {}, observedWorkspaceChanges: new Set(),
  mapConversationMessagesToEntries: messages => messages,
  findLatestConversationRuntimeSelection: () => null,
  hasCanonicalAssistantHandoff: entries => entries.some(entry => entry.id === "canonical"),
  setConversationLastSeq() {},
  acceptRetryEvents: (conversation, events, cursor) => retryPages.push({ conversation, events, cursor }),
  acceptStatistics: (_scope, data) => Boolean(data),
  requestStatistics() { throw new Error("unexpected statistics catch-up") },
  shouldApplyConversationProjection: ({ conversationId, selectedConversationId, requestId, latestRequestId }) => conversationId === selectedConversationId && requestId === latestRequestId,
  capabilityExposureSelectionRef: { current: null }, setCapabilityExposureSelection() {}, setCapabilityExposurePolicy() {},
  capabilityExposureConfirmedRef: { current: null }, capabilityExposureConfirmedRevisionRef: { current: 0 },
  runtimeStoreRef: { current: { ...scope.runtimeStoreRef.current, dispatch() {} } },
  hydratedConversationIdRef: { current: "a" }, entriesRef: { current: visibleEntries },
  setEntries: update => { visibleEntries = update(visibleEntries) },
  reduceCurrentTimeline: (_current, action) => action.entries,
  displayedConversationIdRef: { current: "a" }, setDisplayedConversationId() {},
  setHydratedConversationId() {}, setOlderMessagesError() {},
  terminalPageKey, setHydratedTranscriptRun: key => hydratedRuns.push(key),
}
const sync = callback("syncLatestConversationMessagesPage", projectionScope)
const initial = sync("a", null, "coalesce"), terminal = sync("a", { runId: "run", messageSeqEnd: 2 }), ordinary = sync("a", null, "coalesce")
beforeTerminal.resolve({ messages: [{ id: "old" }], next_seq: 1 })
await initial
for (let i = 0; i < 5; i++) await Promise.resolve()
assert.equal(pageReads, 2)
const canonicalMessage = {id:"canonical", conversation_id:"a", role:"assistant", run_id:"run"}
afterTerminal.resolve({ messages: [canonicalMessage], next_seq: 2 })
assert.equal(await terminal, true); await ordinary
assert.deepEqual(hydratedRuns, ["a/run/2"], "only the projected page supplies evidence for acknowledging its execution epoch")
assert.deepEqual(retryPages, [{ conversation: "a", events: undefined, cursor: undefined }])
retryPages.length = 0
assert.deepEqual(visibleEntries, [{ ...canonicalMessage, eventCoverage: 2 }], "confirmed terminal data must reach the latest projection")

const abandonedPage = deferred()
let selectionReads = 0
const appliedWatermarks = [], appliedStatistics = []
const selectionScope = {
  ...projectionScope,
  latestPageLoader: new ConversationPageLoader(),
  currentConversationIdRef: { current: "a" },
  messageProjectionRequestRef: { current: 0 },
  sendViewRef: { current: { session: "fixture", generation: 0 } },
  getConversationMessages: () => ++selectionReads === 1 ? abandonedPage.promise : Promise.resolve({
    messages: [{ id: "current" }], next_seq: 10,
    model_retry_events: [{ seq: 9 }], model_retry_cursor: "current",
  }),
  getConversation: async () => ({ id: "a", statistics: { steps: selectionReads } }),
  setConversationLastSeq: (_conversation, seq) => { appliedWatermarks.push(seq) },
  acceptStatistics: (_scope, data) => {
    if (!data) return false
    appliedStatistics.push(data.steps)
    return true
  },
}
const syncSelection = callback("syncLatestConversationMessagesPage", selectionScope)
const abandoned = syncSelection("a", null, "coalesce")
selectionScope.currentConversationIdRef.current = "b"
selectionScope.sendViewRef.current.generation++
selectionScope.currentConversationIdRef.current = "a"
selectionScope.sendViewRef.current.generation++
const selected = syncSelection("a", null, "coalesce")
assert.equal(selectionReads, 2, "reselecting a conversation can load without waiting for its abandoned read")
await selected
abandonedPage.resolve({ messages: [{ id: "not-displayed" }], next_seq: 20,
  model_retry_events: [{ seq: 19 }], model_retry_cursor: "stale" })
await abandoned
assert.deepEqual(visibleEntries, [{ id: "current" }])
assert.deepEqual(appliedStatistics, [2])
assert.deepEqual(retryPages, [{ conversation: "a", events: [{ seq: 9 }], cursor: "current" }],
  "a discarded read cannot overwrite the selected retry events or cursor")
assert.deepEqual(appliedWatermarks, [10], "a discarded read must not acknowledge events it never projected")

// All explicit post-transition refreshes require a new snapshot, even without
// a terminal watermark (AwaitingHuman, failure, resume, queue mutations).
function declaredFunction(name, scope) {
  let expression
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) expression = node.getText(ast)
    ts.forEachChild(node, visit)
  }
  visit(ast); assert.ok(expression, name)
  const code = ts.transpile(expression, { target: ts.ScriptTarget.ES2022 })
  return new Function("scope", `with(scope) { ${code}; return ${name} }`)(scope)
}
const preQuestion = deferred(), canonicalQuestion = deferred()
let questionReads = 0, awaitingRefresh
const waitingScope = {
  ...projectionScope, latestPageLoader: new ConversationPageLoader(), messageProjectionRequestRef: { current: 0 },
  getConversationMessages: () => (++questionReads === 1 ? preQuestion.promise : canonicalQuestion.promise),
  humanInputSubmissionGenerationRef: { current: 0 }, activeRunIdRef: { current: "run" },
  terminalEventSeenRef: { current: false }, recoveryRequestIdRef: { current: 0 },
  recoveryInFlightRef: { current: false }, assistantEntryIdRef: { current: null },
  clearRecoveryTimer() {}, clearConversationResumeState() {}, completeAssistantEntry() {},
  updateStreamStatus() {}, refreshConversations: async () => {},
}
const syncWaiting = callback("syncLatestConversationMessagesPage", waitingScope)
waitingScope.syncLatestConversationMessagesPage = (...args) => { awaitingRefresh = syncWaiting(...args); return awaitingRefresh }
const initialQuestion = syncWaiting("a", null, "coalesce")
declaredFunction("markAwaitingHuman", waitingScope)("run")
preQuestion.resolve({ messages: [{ id: "pre-question" }], next_seq: 3 })
await initialQuestion
for (let i = 0; i < 5; i++) await Promise.resolve()
assert.equal(questionReads, 2, "AwaitingHuman must fetch after its canonical commit")
canonicalQuestion.resolve({ messages: [{ id: "question" }], next_seq: 4 })
await awaitingRefresh
assert.deepEqual(visibleEntries, [{ id: "question" }])

console.log("Request efficiency checks passed: production callbacks, handoff freshness, stale coverage, auth isolation and retry")
