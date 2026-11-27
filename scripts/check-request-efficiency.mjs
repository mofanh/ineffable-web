import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import ts from "typescript"
import { ConversationPageLoader } from "../src/features/chat/model/conversation-page-loader.ts"
import { transcriptRunKey } from "../src/features/chat/model/use-sidebar-read-receipt.ts"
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
  accessToken: "fixture", currentConversationIdRef: { current: "a" }, messageProjectionRequestRef: { current: 0 },
  capabilityExposureSaveRevisionRef: { current: 0 }, sendViewRef: { current: { generation: 0 } },
  capabilityExposurePendingSavesRef: { current: new Map() },
  setIsLoadingMessages() {}, CONVERSATION_MESSAGES_PAGE_LIMIT: 40,
  latestPageLoader: new ConversationPageLoader(),
  getConversationMessages: () => { messages++; return new Promise(() => {}) },
  getConversation: () => { details++; return new Promise(() => {}) },
  catchupInFlightRef: { current: false }, activeStreamConversationIdRef: { current: null },
  streamStatusRef: { current: "idle" }, conversationSeqRef: { current: new Map() }, hydratedConversationIdRef: { current: null },
}
scope.syncLatestConversationMessagesPage = callback("syncLatestConversationMessagesPage", scope)
void scope.syncLatestConversationMessagesPage("a", null, "coalesce")
void callback("syncConversationIfBehind", scope)("a")
assert.deepEqual({ messages, details }, { messages: 1, details: 1 })

// A handoff barrier must own the snapshot used by later ordinary projections.
const beforeTerminal = deferred(), afterTerminal = deferred()
let pageReads = 0, visibleEntries = [{ id: "old" }]
const hydratedRuns = []
const projectionScope = {
  ...scope, latestPageLoader: new ConversationPageLoader(),
  messageProjectionRequestRef: { current: 0 },
  historyFailureNotifiedRef: { current: null },
  getConversationMessages: () => (++pageReads === 1 ? beforeTerminal.promise : afterTerminal.promise),
  getConversation: async () => ({ id: "a", current_run: { id: "run", execution_epoch: pageReads } }),
  notifyWorkspaceOutputMessages() {}, observedWorkspaceChanges: new Set(),
  mapConversationMessagesToEntries: messages => messages,
  findLatestConversationRuntimeSelection: () => null,
  hasCanonicalAssistantHandoff: entries => entries.some(entry => entry.id === "canonical"),
  setConversationLastSeq() {},
  shouldApplyConversationProjection: ({ conversationId, selectedConversationId, requestId, latestRequestId }) => conversationId === selectedConversationId && requestId === latestRequestId,
  capabilityExposureSelectionRef: { current: null }, setCapabilityExposureSelection() {}, setCapabilityExposurePolicy() {},
  capabilityExposureConfirmedRef: { current: null }, capabilityExposureConfirmedRevisionRef: { current: 0 },
  runtimeStoreRef: { current: { dispatch() {} } },
  hydratedConversationIdRef: { current: "a" }, entriesRef: { current: visibleEntries },
  setEntries: update => { visibleEntries = update(visibleEntries) },
  reduceCurrentTimeline: (_current, action) => action.entries,
  displayedConversationIdRef: { current: "a" }, setDisplayedConversationId() {},
  setHydratedConversationId() {}, setOlderMessagesError() {},
  transcriptRunKey, setHydratedTranscriptRun: key => hydratedRuns.push(key),
}
const sync = callback("syncLatestConversationMessagesPage", projectionScope)
const initial = sync("a", null, "coalesce"), terminal = sync("a", { runId: "run", messageSeqEnd: 2 }), ordinary = sync("a", null, "coalesce")
beforeTerminal.resolve({ messages: [{ id: "old" }], next_seq: 1 })
await initial
for (let i = 0; i < 5; i++) await Promise.resolve()
assert.equal(pageReads, 2)
afterTerminal.resolve({ messages: [{ id: "canonical" }], next_seq: 2 })
assert.equal(await terminal, true); await ordinary
assert.deepEqual(hydratedRuns, ["a/run/2"], "only the projected page supplies evidence for acknowledging its execution epoch")
assert.deepEqual(visibleEntries, [{ id: "canonical" }], "confirmed terminal data must reach the latest projection")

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

console.log("Request efficiency checks passed: production callbacks, handoff freshness, auth isolation and retry")
