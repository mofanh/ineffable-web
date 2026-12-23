import "./check-model-retry-events.mjs"
import { buildToolView, getPaneBlocks, hasAgentPaneContent } from "../src/features/chat/chat-pane-state.ts"
import { mapConversationMessagesToEntries } from "../src/features/chat/model/chat-history.ts"
import assert from "node:assert/strict"

import {
  VisualUpdateScheduler,
} from "../src/features/chat/runtime/visual-update-scheduler.ts"
import {
  createDefaultWebNode,
  isWebNodeView,
  MAX_WEB_NODE_PAYLOAD_BYTES,
  validateWebNodeView,
  webNodeRendererKey,
} from "../src/features/chat/web-node.ts"
import { WebNodeProjectionCache, showWorkspaceArtifactsForEntry } from "../src/features/chat/runtime/web-node-projection.ts"
import {
  IncrementalMarkdownProjector,
  splitIncrementalMarkdown,
} from "../src/features/chat/runtime/incremental-markdown.ts"
import {
  extractWorkspaceArtifacts,
} from "../src/features/chat/runtime/workspace-artifacts.ts"
import { mergeAssistantDeltaEvents } from "../src/features/chat/runtime/assistant-event-coalescing.ts"
import {
  ConversationWindowCache,
  measureConversationWindow,
} from "../src/features/chat/model/conversation-window-cache.ts"
import {
  hasCanonicalAssistantHandoff,
  reduceConversationTimeline,
} from "../src/features/chat/model/conversation-entry-reconciliation.ts"

function fakeSchedulerHost() {
  let nextHandle = 1
  const frames = new Map()
  const timers = new Map()
  return {
    host: {
      requestFrame(callback) {
        const handle = nextHandle++
        frames.set(handle, callback)
        return handle
      },
      cancelFrame(handle) {
        frames.delete(handle)
      },
      setTimer(callback) {
        const handle = nextHandle++
        timers.set(handle, callback)
        return handle
      },
      clearTimer(handle) {
        timers.delete(handle)
      },
    },
    flushFrame() {
      const callbacks = [...frames.values()]
      frames.clear()
      callbacks.forEach((callback) => callback())
    },
    flushTimer() {
      const callbacks = [...timers.values()]
      timers.clear()
      callbacks.forEach((callback) => callback())
    },
    pendingFrames: () => frames.size,
    pendingTimers: () => timers.size,
  }
}

const frameHost = fakeSchedulerHost()
const framePublishes = []
const scheduler = new VisualUpdateScheduler(
  frameHost.host,
  (updates) => framePublishes.push([...updates])
)
for (let index = 0; index < 1000; index += 1) {
  scheduler.enqueue(index)
}
assert.equal(frameHost.pendingFrames(), 1)
assert.equal(frameHost.pendingTimers(), 1)
frameHost.flushFrame()
assert.equal(framePublishes.length, 1)
assert.equal(framePublishes[0].length, 1000)
frameHost.flushTimer()
assert.equal(framePublishes.length, 1, "timer fallback must not republish a frame")

const immediateHost = fakeSchedulerHost()
const immediatePublishes = []
const immediateScheduler = new VisualUpdateScheduler(
  immediateHost.host,
  (updates) => immediatePublishes.push([...updates])
)
immediateScheduler.enqueue("delta")
immediateScheduler.enqueue("terminal", "immediate")
assert.deepEqual(immediatePublishes, [["delta", "terminal"]])
assert.equal(immediateHost.pendingFrames(), 0)
assert.equal(immediateHost.pendingTimers(), 0)

const hiddenHost = fakeSchedulerHost()
const hiddenPublishes = []
const hiddenScheduler = new VisualUpdateScheduler(
  hiddenHost.host,
  (updates) => hiddenPublishes.push([...updates])
)
hiddenScheduler.enqueue("background-delta")
hiddenHost.flushTimer()
assert.deepEqual(hiddenPublishes, [["background-delta"]])
hiddenHost.flushFrame()
assert.equal(hiddenPublishes.length, 1)

const discardedHost = fakeSchedulerHost()
const discardedPublishes = []
const discardedScheduler = new VisualUpdateScheduler(
  discardedHost.host,
  (updates) => discardedPublishes.push([...updates])
)
discardedScheduler.enqueue("stale-conversation-delta")
discardedScheduler.discardPending()
discardedHost.flushFrame()
discardedHost.flushTimer()
assert.deepEqual(discardedPublishes, [])
discardedScheduler.enqueue("live-delta-after-effect-replay")
discardedHost.flushFrame()
assert.deepEqual(
  discardedPublishes,
  [["live-delta-after-effect-replay"]],
  "effect cleanup must cancel stale work without permanently disabling the scheduler"
)

const node = createDefaultWebNode({
  renderer: "text",
  nodeId: "node-1",
  status: "running",
  payload: { content: "hello" },
  fallback: { title: "Text" },
})
assert.equal(isWebNodeView(node), true)
assert.equal(webNodeRendererKey(node), "ineffable.web.default:text")
assert.equal(isWebNodeView({ ...node, nodeId: "" }), false)
assert.equal(validateWebNodeView({ ...node, schemaVersion: 2 }).ok, false)
assert.equal(
  validateWebNodeView({ ...node, payload: { moduleUrl: "https://evil.invalid/ui.js" } })
    .ok,
  false
)
assert.equal(
  validateWebNodeView({ ...node, payload: "x".repeat(MAX_WEB_NODE_PAYLOAD_BYTES) }).ok,
  false
)

const firstBlock = { id: "text-1", type: "text", content: "stable" }
const tailBlock = { id: "text-2", type: "text", content: "a" }
const pane = {
  activeThinkBlockId: null,
  activeThinkMode: null,
  pendingTagBuffer: "",
  blockOrder: [firstBlock.id, tailBlock.id],
  blocks: { [firstBlock.id]: firstBlock, [tailBlock.id]: tailBlock },
  tools: {},
  receivedTextDelta: true,
}
const projectionCache = new WebNodeProjectionCache()
const firstProjection = projectionCache.project(pane, {
  streaming: true,
  canRespondToUserInput: false,
})
const nextTailBlock = { ...tailBlock, content: "ab" }
const secondProjection = projectionCache.project(
  {
    ...pane,
    blocks: { ...pane.blocks, [tailBlock.id]: nextTailBlock },
  },
  { streaming: true, canRespondToUserInput: false }
)
assert.equal(
  firstProjection[0],
  secondProjection[0],
  "stable sibling must retain its WebNode identity"
)
assert.notEqual(firstProjection[1], secondProjection[1])

const blankBlock = { id: "text-blank", type: "text", content: "\n  \n" }
const paneWithBlankText = {
  ...pane,
  blockOrder: [firstBlock.id, blankBlock.id, tailBlock.id],
  blocks: { ...pane.blocks, [blankBlock.id]: blankBlock },
}
const visibleProjection = projectionCache.project(paneWithBlankText, {
  streaming: true,
  canRespondToUserInput: false,
})
assert.deepEqual(visibleProjection.map((item) => item.nodeId), [firstBlock.id, tailBlock.id])
assert.equal(visibleProjection[1].status, "running")
assert.deepEqual(getPaneBlocks(paneWithBlankText).map((block) => block.id), [firstBlock.id, tailBlock.id])
assert.equal(hasAgentPaneContent({
  ...paneWithBlankText,
  blockOrder: [blankBlock.id],
}), false)
const visibleBlank = { ...blankBlock, content: "Now visible" }
const projectionAfterText = projectionCache.project(
  { ...paneWithBlankText, blocks: { ...paneWithBlankText.blocks, [blankBlock.id]: visibleBlank } },
  { streaming: true, canRespondToUserInput: false }
)
assert.deepEqual(
  projectionAfterText.map((item) => item.nodeId),
  [firstBlock.id, blankBlock.id, tailBlock.id]
)
const imageOnlyBlock = { ...blankBlock, images: [{ version_id: "image-version" }] }
assert.equal(
  projectionCache.project(
    { ...paneWithBlankText, blocks: { ...paneWithBlankText.blocks, [blankBlock.id]: imageOnlyBlock } },
    { streaming: true, canRespondToUserInput: false }
  ).length,
  3
)

const subagent = {
  ...pane,
  id: "subagent-1",
  name: "Verifier",
  status: "done",
}
const projectionWithSubagent = projectionCache.project(
  pane,
  { streaming: true, canRespondToUserInput: false },
  { order: [subagent.id], records: { [subagent.id]: subagent } }
)
const subagentNode = projectionWithSubagent.at(-1)
const projectionAfterMainTail = projectionCache.project(
  { ...pane, blocks: { ...pane.blocks, [tailBlock.id]: nextTailBlock } },
  { streaming: true, canRespondToUserInput: false },
  { order: [subagent.id], records: { [subagent.id]: subagent } }
)
assert.equal(subagentNode?.renderer, "subagent")
assert.equal(
  subagentNode,
  projectionAfterMainTail.at(-1),
  "subagent NodeSeat projection must retain identity during main text updates"
)

const markdown = [
  "# Stable heading\n\n",
  "Stable paragraph.\n\n",
  "```ts\nconst value = 1\n\nconst next = 2\n```\n\n",
  "Streaming tail",
].join("")
const streamingSegments = splitIncrementalMarkdown(markdown, false)
assert.equal(streamingSegments.length, 4)
assert.equal(streamingSegments[0].stable, true)
assert.equal(streamingSegments[1].stable, true)
assert.equal(streamingSegments[2].stable, false)
assert.match(streamingSegments[2].content, /const next = 2/)
const settledSegments = splitIncrementalMarkdown(markdown, true)
assert.deepEqual(settledSegments, [
  { id: "document", content: markdown, stable: true },
])

const longMarkdown = `${"paragraph content\n\n".repeat(6000)}tail`
const longSegments = splitIncrementalMarkdown(longMarkdown, false)
const longerSegments = splitIncrementalMarkdown(`${longMarkdown} grows`, false)
assert.ok(longMarkdown.length > 100_000)
assert.equal(longSegments[0].id, longerSegments[0].id)
assert.equal(longSegments[0].content, longerSegments[0].content)
assert.ok(longSegments.filter((segment) => !segment.stable).length <= 2)
const incrementalProjector = new IncrementalMarkdownProjector()
const cachedLongSegments = incrementalProjector.project(longMarkdown, false)
const extendedLongSegments = incrementalProjector.project(
  `${longMarkdown}\n\nsmall appended tail`,
  false
)
assert.equal(cachedLongSegments[0], extendedLongSegments[0])
assert.ok(
  incrementalProjector.lastScannedCharacters < longMarkdown.length / 10,
  "append must scan only the unstable markdown tail"
)

const mergedHost = fakeSchedulerHost()
const mergedPublishes = []
const mergedScheduler = new VisualUpdateScheduler(
  mergedHost.host,
  (updates) => mergedPublishes.push([...updates]),
  80,
  (previous, next) => `${previous}${next}`
)
for (let index = 0; index < 1000; index += 1) mergedScheduler.enqueue("x")
mergedHost.flushFrame()
assert.equal(mergedPublishes[0].length, 1)
assert.equal(mergedPublishes[0][0].length, 1000)

const deltaHost = fakeSchedulerHost()
const deltaPublishes = []
const deltaScheduler = new VisualUpdateScheduler(
  deltaHost.host,
  (updates) => deltaPublishes.push([...updates]),
  80,
  mergeAssistantDeltaEvents
)
for (let seq = 1; seq <= 1000; seq += 1) {
  deltaScheduler.enqueue({
    event: "model.text.delta",
    seq,
    content: "x",
    metadata: { conversation_id: "conversation-1" },
  })
}
deltaHost.flushFrame()
assert.equal(deltaPublishes[0].length, 1)
assert.equal(deltaPublishes[0][0].content.length, 1000)

const { highlightSettledCode } = await import(
  "../src/features/chat/runtime/chat-syntax-highlighter.ts"
)
const highlighted = await highlightSettledCode("const value = 1", "ts")
assert.match(highlighted ?? "", /class="shiki(?:\s|\")/)
assert.equal(await highlightSettledCode("plain", "unknown-language"), null)

const artifactFixtures = [
  ["report.md", "text/markdown"],
  ["analysis.ts", "text/plain"],
  ["data.json", "application/json"],
  ["chart.png", "image/png"],
  ["archive.bin", "application/octet-stream"],
]
for (const [path, expectedMime] of artifactFixtures) {
  const [artifact] = extractWorkspaceArtifacts({
    id: `tool-${path}`,
    name: "workspace_write_file",
    workspaceChanges: [{ workspaceId: "workspace-1", objectId: `object-${path}`, versionId: "version-1", path, action: "write_file", writeBase: null }],
    input: "",
    output: JSON.stringify({
      object: { id: `object-${path}`, workspace_id: "workspace-1", path },
      version_id: "version-1",
      version_no: 1,
    }),
    status: "succeeded",
  })
  assert.equal(artifact?.mimeType, expectedMime)
  assert.equal(artifact?.path, path)
  assert.deepEqual([artifact.workspaceId, artifact.objectId, artifact.versionId], ["workspace-1", "object-" + path, "version-1"])
  assert.equal("content" in artifact, false)
}
assert.deepEqual(
  extractWorkspaceArtifacts({
    workspaceChanges: [{ workspaceId: "space", objectId: "object", path: "test.md", versionId: "v2", action: "write_file" }],
    id: "failed",
    name: "publish_sandbox_file",
    input: "",
    output: JSON.stringify({ workspace_id: "secret", object_id: "secret" }),
    status: "failed",
  }),
  []
)

const artifactTool = {
  id: "publish-1",
  workspaceChanges: [{ workspaceId: "workspace-1", objectId: "object-1", versionId: "version-1", path: "results/report.md", action: "write_file", writeBase: { kind: "created" } }],
  name: "publish_sandbox_file",
  input: "",
  output: JSON.stringify({
    workspace_id: "workspace-1",
    object_id: "object-1",
    version_id: "version-1",
    path: "results/report.md",
    mime_type: "text/markdown",
    size_bytes: 42,
  }),
  status: "succeeded",
}
const artifactPane = {
  ...pane,
  blockOrder: [...pane.blockOrder, "tool-block"],
  blocks: {
    ...pane.blocks,
    "tool-block": { id: "tool-block", type: "tool", toolId: artifactTool.id },
  },
  tools: { [artifactTool.id]: artifactTool },
}
const artifactProjectionCache = new WebNodeProjectionCache()
const artifactEntry = { role: "assistant", id: "answer", runId: "run-1", status: "done", pane: artifactPane, subagentOrder: [], subagents: {} }
const artifactOptions = status => ({ streaming: false, canRespondToUserInput: false,
  showWorkspaceArtifacts: showWorkspaceArtifactsForEntry({ ...artifactEntry, runStatus: status }) })
for (const status of [undefined, "queued", "streaming", "resuming", "awaiting_human", "suspended"]) {
  assert.equal(artifactProjectionCache.project(artifactPane, artifactOptions(status)).some(node => node.renderer === "artifact-stack"), false,
    `workspace artifacts stay hidden while run state is ${status}`)
}
for (const status of ["completed", "failed", "cancelled"]) {
  assert.equal(artifactProjectionCache.project(artifactPane, artifactOptions(status)).at(-1)?.renderer, "artifact-stack",
    `workspace artifacts appear after ${status}`)
}
const reportTurn = [artifactEntry, { role: "agent-report", id: "report", report: { name: "agent" } }, { ...artifactEntry, id: "later", pane }]
assert.equal(artifactProjectionCache.project(pane, artifactOptions("streaming"), undefined, reportTurn).some(node => node.renderer === "artifact-stack"), false,
  "earlier report sections stay hidden while their shared run is active")
assert.equal(artifactProjectionCache.project(pane, artifactOptions("completed"), undefined, reportTurn).filter(node => node.renderer === "artifact-stack").length, 1,
  "terminal status invalidates cached report sections")
const artifactProjection = artifactProjectionCache.project(artifactPane, {
  streaming: false,
  canRespondToUserInput: false,
  showWorkspaceArtifacts: true,
})
const artifactNode = artifactProjection.at(-1)
const artifactProjectionAfterText = artifactProjectionCache.project(
  {
    ...artifactPane,
    blocks: {
      ...artifactPane.blocks,
      [tailBlock.id]: { ...tailBlock, content: "changed text" },
    },
  },
  { streaming: false, canRespondToUserInput: false, showWorkspaceArtifacts: true }
)
assert.equal(artifactNode?.renderer, "artifact-stack")
assert.equal(
  artifactNode,
  artifactProjectionAfterText.at(-1),
  "settled artifact stack must retain identity when only text changes"
)

const windowSnapshot = (id) => ({
  entries: [{ id, role: "system", content: id }],
  renderedEntryLimit: 40,
  olderMessagesCursor: null,
  hasOlderMessages: false,
  scrollAnchor: { atBottom: false, scrollTop: 120 },
})
const windowCache = new ConversationWindowCache(2, 3)
windowCache.set("a", windowSnapshot("a"))
windowCache.set("b", windowSnapshot("b"))
assert.equal(windowCache.get("a")?.scrollAnchor.scrollTop, 120)
windowCache.set("c", windowSnapshot("c"))
assert.deepEqual(windowCache.ids(), ["a", "c"], "LRU access must protect the active window")
windowCache.set("oversized", {
  ...windowSnapshot("oversized"),
  entries: Array.from({ length: 4 }, (_, index) => ({
    id: `oversized-${index}`,
    role: "system",
    content: "x",
  })),
})
assert.equal(windowCache.get("oversized"), null, "an oversized window must not enter the cache")
const byteBoundedCache = new ConversationWindowCache(2, 10, 100)
byteBoundedCache.set("large-content", {
  ...windowSnapshot("large-content"),
  entries: [{ id: "large-content", role: "system", content: "x".repeat(100) }],
})
assert.equal(
  byteBoundedCache.get("large-content"),
  null,
  "a low-node window that exceeds the byte budget must not enter the cache"
)
let visitedLongHistoryEntries = 0
const boundedScanCache = new ConversationWindowCache(2, 3, 1024)
boundedScanCache.set("long-history", {
  ...windowSnapshot("long-history"),
  entries: Array.from({ length: 10_000 }, (_, index) => ({
    id: `long-${index}`,
    get role() {
      visitedLongHistoryEntries += 1
      return "system"
    },
    content: "x",
  })),
})
assert.ok(
  visitedLongHistoryEntries <= 4,
  `cache admission must stop at the fixed node budget, visited ${visitedLongHistoryEntries}`
)

const assistantHistoryEntry = (id, runId, content) => ({
  id,
  role: "assistant",
  runId,
  status: "done",
  pane: {
    blockOrder: [`${id}-text`],
    blocks: {
      [`${id}-text`]: { id: `${id}-text`, type: "text", content },
    },
    tools: {},
    activeThinkBlockId: null,
    activeThinkMode: null,
    pendingTagBuffer: "",
    receivedTextDelta: true,
  },
  subagentOrder: [],
  subagents: {},
})
const olderRunUnit = assistantHistoryEntry("older-unit", "shared-run", "same output")
const localRunDraft = assistantHistoryEntry(
  "assistant-123-local",
  "shared-run",
  "same output"
)
const latestRunUnit = assistantHistoryEntry("latest-unit", "shared-run", "same output")
assert.deepEqual(
  reduceConversationTimeline(
    [olderRunUnit, localRunDraft],
    { type: "canonical-patch", entries: [latestRunUnit] }
  ).map((entry) => entry.id),
  ["older-unit", "latest-unit"],
  "latest reconciliation must replace only the local draft and preserve older same-run units"
)

const staleTerminalUnit = {
  ...assistantHistoryEntry("stale-terminal", "terminal-run", "before final"),
  canonicalMessageSeqEnd: 82,
}
const liveTerminalDraft = assistantHistoryEntry(
  "assistant-terminal-local",
  "terminal-run",
  "final body"
)
const terminalHandoff = { runId: "terminal-run", messageSeqEnd: 83 }
assert.equal(
  hasCanonicalAssistantHandoff([staleTerminalUnit], terminalHandoff),
  false,
  "a stale canonical page must not acknowledge the terminal watermark"
)
assert.deepEqual(
  reduceConversationTimeline(
    [liveTerminalDraft],
    {
      type: "canonical-patch",
      entries: [staleTerminalUnit],
      handoff: terminalHandoff,
    }
  ).map((entry) => entry.id),
  ["assistant-terminal-local"],
  "terminal reconciliation must retain live body until canonical output is visible"
)
const committedTerminalUnit = {
  ...assistantHistoryEntry("committed-terminal", "terminal-run", "final body"),
  canonicalMessageSeqEnd: 83,
}
assert.equal(
  hasCanonicalAssistantHandoff([committedTerminalUnit], terminalHandoff),
  true,
  "the canonical terminal watermark must explicitly acknowledge handoff"
)
assert.deepEqual(
  reduceConversationTimeline(
    [liveTerminalDraft],
    {
      type: "canonical-patch",
      entries: [committedTerminalUnit],
      handoff: terminalHandoff,
    }
  ).map((entry) => entry.id),
  ["committed-terminal"],
  "confirmed canonical output must replace the local live entry exactly once"
)

const orderedTimeline = reduceConversationTimeline([], {
  type: "hydrate",
  entries: [
    {
      ...committedTerminalUnit,
      timelineSeq: 2,
      timelineUnitId: "run:terminal-run:anchor:2",
    },
    {
      id: "message:trigger",
      role: "user",
      content: "trigger",
      timelineSeq: 1,
      timelineUnitId: "message:trigger",
    },
  ],
})
assert.deepEqual(
  orderedTimeline.map((entry) => entry.role),
  ["user", "assistant"],
  "canonical timeline order must not depend on response or merge array position"
)

let deeplyNestedPayload = "leaf"
for (let depth = 0; depth < 20_000; depth += 1) {
  deeplyNestedPayload = { child: deeplyNestedPayload }
}
const pluginEntry = {
  ...assistantHistoryEntry("plugin-entry", "plugin-run", ""),
  pane: {
    ...assistantHistoryEntry("plugin-entry", "plugin-run", "").pane,
    blockOrder: ["deep-plugin"],
    blocks: {
      "deep-plugin": {
        id: "deep-plugin",
        type: "plugin",
        node: { payload: deeplyNestedPayload },
      },
    },
  },
}
assert.doesNotThrow(
  () => measureConversationWindow([pluginEntry]),
  "deep plugin payload measurement must use an explicit stack"
)
const throwingPayload = {}
Object.defineProperty(throwingPayload, "broken", {
  enumerable: true,
  get() {
    throw new Error("unreadable plugin payload")
  },
})
const throwingEntry = {
  ...pluginEntry,
  id: "throwing-entry",
  pane: {
    ...pluginEntry.pane,
    blocks: {
      "deep-plugin": {
        ...pluginEntry.pane.blocks["deep-plugin"],
        node: { payload: throwingPayload },
      },
    },
  },
}
const defensiveCache = new ConversationWindowCache()
assert.doesNotThrow(() =>
  defensiveCache.set("throwing", {
    ...windowSnapshot("throwing"),
    entries: [throwingEntry],
  })
)
assert.equal(
  defensiveCache.get("throwing"),
  null,
  "an unmeasurable optional snapshot must be skipped"
)

const historyRecord = (id, seq, content) => ({
  id, conversation_id: "pagination", run_id: "same-run", role: "assistant",
  message_type: "output", content, metadata_json: {}, canonical_seq: seq,
  timeline_seq: 1, timeline_unit_id: "run:same-run:anchor:1", created_at: "2026-09-12T00:00:00Z",
})
const oldRecord = historyRecord("prefix", 1, "prefix")
const tailRecord = historyRecord("tail", 2, "tail")
const whole = mapConversationMessagesToEntries([oldRecord, tailRecord])
const tailPage = mapConversationMessagesToEntries([tailRecord])
const handedOff = reduceConversationTimeline(whole, {type: "canonical-patch", entries: tailPage})
const handoffText = handedOff[0].pane.blockOrder.map(id => handedOff[0].pane.blocks[id].content).join("")
assert.equal(handoffText, "prefixtail", "a tail-window handoff preserves previously loaded older identities")
const repeatPage = reduceConversationTimeline(handedOff, {type: "prepend-history", entries: whole})
assert.equal(repeatPage[0].pane, handedOff[0].pane, "repeated loaded identities never reproject the pane")

const toolOccurrencePage = occurrence => mapConversationMessagesToEntries([
  {...historyRecord(`call-${occurrence}`, occurrence * 2, ""), message_type: "tool_call",
    metadata_json: {tool_call_id: "reused", tool_name: "read_file", transcript_occurrence_id: `reused#${occurrence}`, full_arguments: `{"part":${occurrence}}`}},
  {...historyRecord(`result-${occurrence}`, occurrence * 2 + 1, `result-${occurrence}`), message_type: "tool_result", role: "tool",
    metadata_json: {tool_call_id: "reused", tool_name: "read_file", transcript_occurrence_id: `reused#${occurrence}`, status: "succeeded"}},
])
const newerToolPage = toolOccurrencePage(2)
const olderToolPage = toolOccurrencePage(1)
const toolPages = reduceConversationTimeline(newerToolPage, {type: "prepend-history", entries: olderToolPage})
assert.deepEqual(Object.keys(toolPages[0].pane.tools), ["reused#1", "reused#2"])
assert.equal(toolPages[0].pane.tools["reused#1"].output, "result-1")
assert.equal(toolPages[0].pane.tools["reused#2"].output, "result-2")
assert.equal(toolPages[0].pane.blockOrder.length, 2)
assert.equal(reduceConversationTimeline(toolPages, {type: "prepend-history", entries: olderToolPage})[0].pane, toolPages[0].pane)
const awaitingResult = {...toolPages[0].pane, tools: {...toolPages[0].pane.tools,
  "reused#2": {...toolPages[0].pane.tools["reused#2"], status: "running", output: ""}}}
const resumedTool = buildToolView(awaitingResult,
  {event: "tool.result", content: "resumed-result", metadata: {tool_call_id: "reused", status: "succeeded"}},
  () => "reused", () => "read_file")
assert.equal(resumedTool.toolId, "reused#2", "a resumed result joins the unfinished persisted occurrence")
assert.equal(resumedTool.tool.output, "resumed-result")

console.log("chat web runtime checks passed")

// Image identity is shared by real-time tools and canonical history, including image-only input.
{
  const image = { workspace_id: "00000000-0000-0000-0000-000000000001", object_id: "00000000-0000-0000-0000-000000000002", version_id: "00000000-0000-0000-0000-000000000003", mime_type: "image/png", width: 2, height: 3, size_bytes: 100 }
  const entries = mapConversationMessagesToEntries([{ id: "image-user", conversation_id: "images", role: "user", message_type: "input", content: "", metadata_json: { images: [image] }, created_at: "2026-09-13T00:00:00Z", message_seq: 1, timeline_seq: 1 }])
  assert.equal(entries.length, 1)
  assert.deepEqual(entries[0].images, [image])
  const event = { event: "tool.result", content: "saved", metadata: { images: [image], settlement_status: "succeeded", tool_call_id: "image-call" } }
  const result = buildToolView({ tools: {} }, event, () => "image-call", () => "read_image")
  assert.deepEqual(result.tool.images, [image])
  const duplicate = buildToolView({ tools: { "image-call": result.tool } }, event, () => "image-call", () => "read_image")
  assert.deepEqual(duplicate.tool.images, [image], "replayed image results replace by identity, never append duplicate assets")
}

{
  const operation = {execution_identity: "paid-image", status: "unknown", replayable: false, model: {profile_id: "vision-route", display_name: "Actual visual model"}}
  const result = buildToolView({tools:{}}, {event: "tool.result", content: "unknown", metadata:{tool_call_id:"image",settlement_status:"outcome_unknown",tool_operation:operation}}, () => "image", () => "generate_image")
  assert.equal(result.tool.settlementStatus, "outcome_unknown")
  assert.deepEqual(result.tool.operation, {executionIdentity: "paid-image", status:"unknown", replayable:false, model:{profileId:"vision-route",displayName:"Actual visual model"}})
}
