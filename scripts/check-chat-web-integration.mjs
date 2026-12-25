import { pendingQueueReasonKey } from "../src/features/chat/model/pending-queue-presentation.ts"
import { ToolCallShell } from "../src/features/chat/components/tool-call-shell.tsx"
import { parseWebToolResult, safeWebSourceUrl } from "../src/features/chat/model/web-tool-result.ts"
import { ConversationWindowCache } from "../src/features/chat/model/conversation-window-cache.ts"
import { matchesConversationOperation } from "../src/features/chat/model/conversation-operation-identity.ts"
import { bindAssistantToHumanBoundary } from "../src/features/chat/model/human-input-timeline.ts"
import { reduceConversationTimeline } from "../src/features/chat/model/conversation-entry-reconciliation.ts"
import { renderSpecializedTool } from "../src/features/chat/components/agent-tool-renderers.tsx"
import assert from "node:assert/strict"
import React from "react"
import TestRenderer, { act } from "react-test-renderer"

import { finalizePane, getPaneBlocks } from "../src/features/chat/chat-pane-state.ts"
import {
  createAssistantEntry,
  findLatestConversationRuntimeSelection,
  findAssistantEntryIdForRun,
  mapConversationMessagesToEntries,
  reconcilePendingUserInput,
} from "../src/features/chat/model/chat-history.ts"
import { findEligibleTrialAnswer } from "../src/features/chat/model/agent-trial-verdict.ts"
import {
  projectConversationOutputEvent,
  projectConversationUserInputNeed,
} from "../src/features/chat/runtime/conversation-event-projector.ts"
import { userInputNeedFromEvent } from "../src/features/chat/model/chat-parsing.ts"
import {
  createConversationRunRuntime,
  reduceConversationRunRuntime,
} from "../src/features/chat/runtime/conversation-run-reducer.ts"
import {
  normalizeGatewayEnvelope,
} from "../src/lib/api/chat/gateway-events.ts"
import {
  bindOptimisticUserMessage,
  isActionablePreInput,
  isPendingInputSuccessorRun,
} from "../src/features/chat/model/pending-input.ts"
import { parseSseStream } from "../src/lib/api/chat/sse-stream.ts"
import {
  WebNodeRendererRegistry,
  WebNodeSeat,
} from "../src/features/chat/components/web-node-registry.tsx"
import { WEB_NODE_SCHEMA_VERSION } from "../src/features/chat/web-node.ts"
import {
  getToolCallPresentation,
  getToolCallSummary,
  getToolCallTitle,
  getToolProcessActivity,
} from "../src/features/chat/model/tool-call-presentation.ts"
import { i18n } from "../src/lib/i18n/i18n.ts"
import { parseLeadingJsonObject } from "../src/features/chat/model/leading-json-object.ts"
import { buildToolView, createEmptyAgentPane } from "../src/features/chat/chat-pane-state.ts"
import { extractWorkspaceArtifacts, workspaceResultReference } from "../src/features/chat/runtime/workspace-artifacts.ts"
import { ToolCallCard, WebNodeList } from "../src/features/chat/components/agent-pane.tsx"
import {
  canonicalMessagesToGatewayEvents,
  hasCanonicalAssistantOutput,
} from "../src/features/chat/model/canonical-message-event.ts"
import { ChatMessageList } from "../src/features/chat/components/chat-message-list.tsx"
import {
  commitAcceptedComposerRuntimeSelection,
  readCachedComposerRuntimeSelection,
  reconcileCanonicalComposerRuntimeSelection,
  resolveConfirmedComposerModelProfileId,
  writeCanonicalComposerRuntimeSelection,
  writeComposerRuntimeSelectionDraft,
} from "../src/features/chat/model/composer-runtime-selection.ts"
import {
  capabilityExposureForSubmission,
  reconcileCapabilityExposureDraftPolicy,
} from "../src/features/chat/model/capability-exposure-draft.ts"
import {
  agentNodeManagementTargetKey,
  matchesAgentNodeProjectionTarget,
  resolveAgentEvolutionWorkspaceId,
  resolveAgentNodeTargetConversationId,
} from "../src/features/chat/model/agent-node-management.ts"

globalThis.React = React
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.window = globalThis
globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0)
globalThis.cancelAnimationFrame = (handle) => clearTimeout(handle)
globalThis.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})

const conversationId = "conversation-web-integration"
const runId = "run-web-integration"

assert.deepEqual(
  normalizeGatewayEnvelope({
    status: "guided_injected",
    conversation_id: conversationId,
    message_id: "guided-message",
    pending_id: "42",
  }),
  {
    type: "receipt",
    queued_in_timeline: false,
    status: "guided_injected",
    conversation_id: conversationId,
    message_id: "guided-message",
    pending_id: 42,
    input_request_id: null,
    admission: null,
    seq: null,
    queue_len: null,
  },
  "a guided acknowledgement must not be interpreted as a new run event"
)
for (const status of ["queued", "consuming", "consumed", "cancelled"]) {
  const receipt = normalizeGatewayEnvelope({ status, pending_id: "9", conversation_id: conversationId, message_id: "input", input_request_id: "request" })
  assert.equal(receipt?.type, "receipt")
  assert.equal(receipt?.status, status)
}
for (const pending_id of [0, -1, "NaN", Number.MAX_SAFE_INTEGER + 1]) {
  assert.equal(normalizeGatewayEnvelope({ status: "queued", pending_id, conversation_id: conversationId, message_id: "input" }), null)
}
assert.equal(normalizeGatewayEnvelope({ status: "queued", pending_id: 1 }), null)
assert.equal(isActionablePreInput({ kind: "pre_input", status: "queued" }), true)
assert.equal(
  isActionablePreInput({ kind: "guided", status: "queued" }),
  false,
  "an injected-but-unsettled guided input must not reappear in the actionable queue"
)
assert.equal(isPendingInputSuccessorRun("run-old", "run-new"), true)
assert.equal(
  isPendingInputSuccessorRun("run-old", "run-old"),
  false,
  "the failed predecessor must not be mistaken for a dispatched successor"
)
assert.equal(
  isPendingInputSuccessorRun(null, "run-old"),
  false,
  "a stale or missing predecessor snapshot must not accept an arbitrary run"
)
const optimisticGuidedUser = {
  id: "guided-local",
  role: "user",
  content: "guide",
}
assert.deepEqual(
  bindOptimisticUserMessage([optimisticGuidedUser], "guided-local", "message-1"),
  [
    {
      ...optimisticGuidedUser,
      id: "message:message-1",
      timelineUnitId: "message:message-1",
      deliveryStatus: "received",
    },
  ],
  "guided acknowledgement must bind the optimistic bubble to the canonical message id"
)
assert.deepEqual(
  bindOptimisticUserMessage(
    [
      optimisticGuidedUser,
      { ...optimisticGuidedUser, id: "message:message-1" },
    ],
    "guided-local",
    "message-1"
  ),
  [{ ...optimisticGuidedUser, id: "message:message-1" }],
  "canonical refresh arriving before the acknowledgement must not duplicate the user bubble"
)

const draftCapabilitySelection = { mode: "clean" }
const capabilityPolicy = {
  allowed_modes: ["smart", "clean", "custom"],
  allowed_families: [],
  exposure_budget: { max_count: 8, max_schema_bytes: 16_384 },
  max_prefetched_tools: 4,
  max_dynamic_tools: 4,
  max_discovery_results: 8,
}
assert.equal(
  reconcileCapabilityExposureDraftPolicy(
    draftCapabilitySelection,
    true,
    { mode: "smart" },
    capabilityPolicy
  ),
  draftCapabilitySelection,
  "a token refresh must preserve a user-modified draft mode"
)
assert.deepEqual(
  reconcileCapabilityExposureDraftPolicy(
    { mode: "full" },
    true,
    { mode: "smart" },
    capabilityPolicy
  ),
  { mode: "smart" },
  "a refreshed plan must replace a draft mode that is no longer authorized"
)
assert.equal(
  capabilityExposureForSubmission(draftCapabilitySelection, null, null),
  draftCapabilitySelection,
  "an unsaved conversation must submit its selected capability mode on the first message"
)
assert.equal(
  capabilityExposureForSubmission(
    draftCapabilitySelection,
    conversationId,
    conversationId
  ),
  draftCapabilitySelection,
  "a hydrated conversation may submit its own selected capability mode"
)
assert.equal(
  capabilityExposureForSubmission(
    draftCapabilitySelection,
    conversationId,
    "another-conversation"
  ),
  undefined,
  "an unhydrated conversation must not inherit another conversation's capability mode"
)

assert.equal(
  resolveAgentEvolutionWorkspaceId({
    id: "personal-workspace",
    workspace_type: "personal",
  }),
  undefined,
  "personal Agent Node history must use the user-level evolution scope"
)
assert.equal(
  resolveAgentEvolutionWorkspaceId({
    id: "team-workspace",
    workspace_type: "team",
  }),
  "team-workspace",
  "team Agent Node history must remain workspace scoped"
)
assert.equal(
  resolveAgentNodeTargetConversationId(
    "removed-conversation",
    "current-conversation",
    ["current-conversation", "older-conversation"]
  ),
  "current-conversation",
  "a removed management target must fall back to the current accessible conversation"
)
assert.equal(
  agentNodeManagementTargetKey("conversation-a", undefined),
  "conversation-a:user",
  "personal Agent Node requests must have a stable user-scope identity"
)
assert.equal(
  agentNodeManagementTargetKey("conversation-a", "team-workspace"),
  "conversation-a:team-workspace",
  "team Agent Node requests must include their workspace scope identity"
)
assert.equal(
  matchesAgentNodeProjectionTarget(
    { conversation_id: "conversation-a", workspace_id: null },
    "conversation-a",
    undefined
  ),
  true
)
assert.equal(
  matchesAgentNodeProjectionTarget(
    { conversation_id: "conversation-a", workspace_id: null },
    "conversation-b",
    undefined
  ),
  false,
  "a stale projection must never expose actions for the newly selected target"
)
assert.equal(
  matchesAgentNodeProjectionTarget(
    { conversation_id: "conversation-a", workspace_id: "team-a" },
    "conversation-a",
    "team-b"
  ),
  false,
  "a projection from another workspace scope must never expose actions"
)

function memorySelectionStorage() {
  const values = new Map()
  return {
    getItem(key) {
      return values.get(key) ?? null
    },
    setItem(key, value) {
      values.set(key, String(value))
    },
    removeItem(key) {
      values.delete(key)
    },
  }
}

assert.deepEqual(
  findLatestConversationRuntimeSelection([
    {
      role: "user",
      metadata_json: {
        model_profile_id: "model-latest",
        sandbox: { environment_id: "sandbox-latest" },
      },
    },
    { role: "assistant", model_profile_id: "model-latest", metadata_json: {} },
  ]),
  { modelProfileId: "model-latest", sandboxEnvironmentId: "sandbox-latest" },
  "normal user-to-assistant transcript order must retain the canonical sandbox selection"
)
assert.deepEqual(
  findLatestConversationRuntimeSelection([
    { role: "user", metadata_json: {} },
    {
      role: "user",
      metadata_json: {
        model_profile_id: "model-sandbox",
        sandbox: { environment_id: "sandbox-latest" },
      },
    },
  ]),
  { modelProfileId: "model-sandbox", sandboxEnvironmentId: "sandbox-latest" }
)
assert.deepEqual(
  findLatestConversationRuntimeSelection([
    { role: "user", metadata_json: { model_profile_id: "model-no-sandbox" } },
    { role: "assistant", model_profile_id: "model-no-sandbox" },
  ]),
  { modelProfileId: "model-no-sandbox", sandboxEnvironmentId: "" },
  "an explicit canonical no-sandbox request must survive refresh"
)
assert.deepEqual(
  findLatestConversationRuntimeSelection([
    {
      role: "assistant",
      model_profile_id: "model-from-run-projection",
      metadata_json: {},
    },
  ]),
  {
    modelProfileId: "model-from-run-projection",
    sandboxEnvironmentId: null,
  },
  "a bounded page that omits the trigger input must still restore the authoritative run model without changing the sandbox draft"
)
assert.equal(
  findLatestConversationRuntimeSelection([
    { role: "user", metadata_json: {} },
  ]),
  null,
  "legacy messages without runtime metadata must not overwrite a local draft"
)

const selectionStorage = memorySelectionStorage()
assert.deepEqual(findLatestConversationRuntimeSelection([
  { role: "user", metadata_json: { actor_user_id: "actor", model_profile_id: "model-a", workspace_id: "wa" } },
  { role: "user", metadata_json: { actor_user_id: "actor", model_profile_id: "model-b", workspace_id: "wb", input_progress: { kind: "guided" } } },
]), { modelProfileId: "model-a", sandboxEnvironmentId: "" }, "guided fallback preferences are not the active run configuration")
const goalRound = [
  { role: "user", run_id: "goal-run", metadata_json: {
    model_profile_id: "goal-model",
    input_progress: { message_id: "goal-input", conversation_id: "conversation", phase: "accepted",
      goal_source: { id: "goal", revision: 1, round: 2, round_limit: 8 } },
  } },
  { role: "assistant", run_id: "goal-run", model_profile_id: "goal-model" },
]
assert.deepEqual(findLatestConversationRuntimeSelection([
  { role: "user", metadata_json: { model_profile_id: "manual-model", sandbox: { environment_id: "manual-sandbox" } } },
  ...goalRound,
]), { modelProfileId: "manual-model", sandboxEnvironmentId: "manual-sandbox" }, "goal inputs preserve the manually selected runtime")
assert.equal(findLatestConversationRuntimeSelection(goalRound), null, "a goal-only transcript cannot replace the composer selection")
const oldWorkspaceStorage = memorySelectionStorage()
oldWorkspaceStorage.setItem("ineffable.chat.workspace.old", "revoked-team")
oldWorkspaceStorage.setItem("ineffable.chat.runtime-selection-draft.old", JSON.stringify({ version: 1, modelProfileId: "model-a", sandboxEnvironmentId: "", workspaceId: "revoked-team" }))
assert.deepEqual(readCachedComposerRuntimeSelection(oldWorkspaceStorage, "old"), { modelProfileId: "model-a", sandboxEnvironmentId: "" }, "old workspace bindings cannot re-enter a composer draft")
assert.equal(reconcileCanonicalComposerRuntimeSelection(oldWorkspaceStorage, "old", { modelProfileId: "model-a", sandboxEnvironmentId: "" }), true, "retired workspace metadata cannot block model/sandbox reconciliation")
selectionStorage.setItem(
  `ineffable.chat.runtime-selection-draft.${conversationId}`,
  JSON.stringify({
    modelProfileId: "model-from-legacy-draft",
    sandboxEnvironmentId: "",
  })
)
assert.equal(
  readCachedComposerRuntimeSelection(selectionStorage, conversationId)
    .modelProfileId,
  "",
  "unversioned drafts written by the programmatic sandbox fallback bug must not fence canonical recovery"
)
reconcileCanonicalComposerRuntimeSelection(selectionStorage, conversationId, {
  modelProfileId: "model-a",
  sandboxEnvironmentId: "sandbox-a",
})
writeComposerRuntimeSelectionDraft(selectionStorage, conversationId, {
  modelProfileId: "model-b",
  sandboxEnvironmentId: "",
})
const staleCanonicalMayReplaceDraft = reconcileCanonicalComposerRuntimeSelection(
  selectionStorage,
  conversationId,
  {
    modelProfileId: "model-a-after-terminal-resync",
    sandboxEnvironmentId: "sandbox-a",
  }
)
assert.equal(
  staleCanonicalMayReplaceDraft,
  false,
  "terminal canonical resync must not replace a newer unsent draft"
)
assert.deepEqual(
  readCachedComposerRuntimeSelection(selectionStorage, conversationId),
  { modelProfileId: "model-b", sandboxEnvironmentId: "" },
  "refresh must restore the unsent per-conversation draft before canonical cache"
)
assert.equal(
  reconcileCanonicalComposerRuntimeSelection(selectionStorage, conversationId, {
    modelProfileId: "model-b",
    sandboxEnvironmentId: "",
  }),
  true,
  "matching canonical input must clear an accepted queued draft fence"
)
assert.deepEqual(
  readCachedComposerRuntimeSelection(selectionStorage, conversationId),
  { modelProfileId: "model-b", sandboxEnvironmentId: "" },
  "accepted explicit no-sandbox selection becomes the canonical cache"
)
assert.deepEqual(
  readCachedComposerRuntimeSelection(selectionStorage, null),
  { modelProfileId: "model-b", sandboxEnvironmentId: "" },
  "a new conversation must inherit the most recently accepted selection"
)
writeComposerRuntimeSelectionDraft(selectionStorage, conversationId, {
  modelProfileId: "model-c",
  sandboxEnvironmentId: "sandbox-c",
})
commitAcceptedComposerRuntimeSelection(selectionStorage, conversationId, {
  modelProfileId: "model-c",
  sandboxEnvironmentId: "sandbox-c",
})
assert.deepEqual(
  readCachedComposerRuntimeSelection(selectionStorage, conversationId),
  { modelProfileId: "model-c", sandboxEnvironmentId: "sandbox-c" },
  "a directly accepted run must commit and clear its manual draft"
)
writeComposerRuntimeSelectionDraft(selectionStorage, conversationId, {
  modelProfileId: "model-a-submitted",
  sandboxEnvironmentId: "sandbox-a-submitted",
})
writeComposerRuntimeSelectionDraft(selectionStorage, conversationId, {
  modelProfileId: "model-b-selected-after-submit",
  sandboxEnvironmentId: "sandbox-b-selected-after-submit",
})
commitAcceptedComposerRuntimeSelection(selectionStorage, conversationId, {
  modelProfileId: "model-a-submitted",
  sandboxEnvironmentId: "sandbox-a-submitted",
})
assert.deepEqual(
  readCachedComposerRuntimeSelection(selectionStorage, conversationId),
  {
    modelProfileId: "model-b-selected-after-submit",
    sandboxEnvironmentId: "sandbox-b-selected-after-submit",
  },
  "an older request acknowledgement must not delete a newer manual draft"
)
assert.equal(
  reconcileCanonicalComposerRuntimeSelection(selectionStorage, conversationId, {
    modelProfileId: "model-a-submitted",
    sandboxEnvironmentId: "sandbox-a-submitted",
  }),
  false,
  "the newer draft must continue fencing terminal canonical resync for the older request"
)
writeComposerRuntimeSelectionDraft(selectionStorage, conversationId, {
  modelProfileId: "removed-model",
  sandboxEnvironmentId: "removed-sandbox",
})
assert.deepEqual(
  readCachedComposerRuntimeSelection(selectionStorage, conversationId),
  { modelProfileId: "removed-model", sandboxEnvironmentId: "removed-sandbox" },
  "unavailable choices remain explicit drafts until the user changes them"
)
assert.equal(resolveConfirmedComposerModelProfileId("removed-model", true, ["available-model"]), "")
assert.equal(reconcileCanonicalComposerRuntimeSelection(selectionStorage, conversationId, {
  modelProfileId: "removed-model", sandboxEnvironmentId: "removed-sandbox",
}), true)
assert.deepEqual(readCachedComposerRuntimeSelection(selectionStorage, conversationId), {
  modelProfileId: "removed-model", sandboxEnvironmentId: "removed-sandbox",
}, "canonical recovery preserves unavailable runtime choices")
const reasoningSelection = { modelProfileId: "model-a", reasoningEffort: "high", sandboxEnvironmentId: "" }
commitAcceptedComposerRuntimeSelection(selectionStorage, conversationId, reasoningSelection)
reconcileCanonicalComposerRuntimeSelection(selectionStorage, conversationId, {
  modelProfileId: "model-a", sandboxEnvironmentId: null,
})
assert.deepEqual(readCachedComposerRuntimeSelection(selectionStorage, conversationId), reasoningSelection,
  "an assistant-only page does not erase an accepted reasoning effort")
reconcileCanonicalComposerRuntimeSelection(selectionStorage, conversationId, {
  modelProfileId: "model-a", sandboxEnvironmentId: "",
})
assert.deepEqual(readCachedComposerRuntimeSelection(selectionStorage, conversationId), {
  modelProfileId: "model-a", sandboxEnvironmentId: "",
}, "a canonical user input with its model default clears the explicit effort")
commitAcceptedComposerRuntimeSelection(selectionStorage, conversationId, reasoningSelection, { canonicalSeq: 3 })
assert.equal(reconcileCanonicalComposerRuntimeSelection(selectionStorage, conversationId, {
  modelProfileId: "model-a", sandboxEnvironmentId: "", canonicalSeq: 1,
}), false, "a pre-ACK snapshot cannot overwrite the queued input's selection")
assert.deepEqual(readCachedComposerRuntimeSelection(selectionStorage, conversationId), reasoningSelection)
const newestPreference = findLatestConversationRuntimeSelection([], {
  canonical_seq: 4, model_profile_id: "model-a", reasoning_effort: "low", sandbox_environment_id: null,
})
assert.equal(reconcileCanonicalComposerRuntimeSelection(selectionStorage, conversationId, newestPreference), true)
assert.deepEqual(readCachedComposerRuntimeSelection(selectionStorage, conversationId), {
  modelProfileId: "model-a", sandboxEnvironmentId: "", reasoningEffort: "low",
}, "an empty history page still carries the latest admitted input preference")
assert.equal(
  resolveConfirmedComposerModelProfileId("cached-model", false, []),
  "",
  "a request must omit an unverified cached model while the catalog is unresolved"
)
assert.equal(
  resolveConfirmedComposerModelProfileId(
    "available-model",
    true,
    ["available-model"]
  ),
  "available-model",
  "a request must preserve a model confirmed by the loaded catalog"
)

const runningCommand = {
  id: "tool-command",
  name: "exec_command",
  input: JSON.stringify({ command: "npm   run  build\n" }),
  output: "",
  status: "running",
}
assert.match(getToolCallTitle(runningCommand), /npm run build/)
assert.deepEqual(getToolCallPresentation(runningCommand).action, {
  label: i18n.t("chat.agent.toolTitles.executeCommand"), target: "npm run build", kind: "terminal",
})
const describedCommand = getToolCallPresentation({
  ...runningCommand,
  input: JSON.stringify({ command: "npm   run  build\n", description: "Build the web app" }),
})
assert.equal(describedCommand.action.target, "Build the web app")
assert.equal(describedCommand.action.targetIsDescription, true)
assert.equal(describedCommand.terminalCommand.command, "npm   run  build\n")
assert.equal(getToolCallSummary(runningCommand), null)
assert.equal(
  getToolCallSummary({
    ...runningCommand,
    status: "succeeded",
    output: JSON.stringify({ exit_code: 0, output: "build complete\nnext line" }),
  }),
  `${i18n.t("chat.agent.exitCode")} 0`
)
assert.equal(
  getToolCallSummary({
    ...runningCommand,
    status: "failed",
    output: JSON.stringify({ error: "permission denied\nretry with access" }),
  }),
  "permission denied retry with access"
)
const fileRead = {
  id: "tool-read",
  name: "read_file",
  input: JSON.stringify({ path: "src/app.ts" }),
  output: `file body\n\n[read_file metadata] ${JSON.stringify({ start_line: 1, end_line: 100, returned_lines: 100, total_lines: 100, truncated: false, line_truncated: false, next_offset: null })}`,
  status: "succeeded",
}
assert.match(getToolCallTitle(fileRead), /src\/app\.ts/)
assert.deepEqual(getToolCallPresentation(fileRead).action, {
  label: i18n.t("chat.agent.toolTitles.readFile"), target: "src/app.ts", kind: "read",
})
for (const [facts, expected] of [
  [{status:"failed",settlementStatus:"not_started"}, i18n.t("trajectory.statuses.not_started")],
  [{status:"failed",settlementStatus:"denied"}, i18n.t("trajectory.statuses.denied")],
  [{status:"failed",settlementStatus:"timed_out"}, i18n.t("trajectory.statuses.timed_out")],
  [{settlementStatus:"outcome_unknown"}, i18n.t("trajectory.statuses.outcome_unknown")],
  [{operation:{status:"save_pending",executionIdentity:"operation",replayable:false}}, i18n.t("chat.agent.storagePending")],
]) {
  let shell
  await act(async () => { shell=TestRenderer.create(React.createElement(ToolCallShell,{tool:{...fileRead,...facts}},"details")) })
  const label=shell.root.findByProps({"data-tool-status-label":true})
  assert.equal(label.props.children,expected)
  assert.notEqual(label.props.className,"sr-only","unsettled operations require visible status")
  await act(async()=>shell.unmount())
}
const discovered = { ...fileRead, name: "tools", input: JSON.stringify({ command: "search", query: "docs" }) }
const match = { name: "workspace.search", provider_id: "gw", description: "Find docs." }
const found = { ...discovered, output: JSON.stringify({ matches: [match], working_set: { hidden: true } }) }
assert.equal(getToolCallPresentation(found).discoveryPreview.content, "workspace.search · gw\nFind docs.")
assert.equal(getToolCallPresentation({ ...found, status: "failed" }).discoveryPreview, null)
assert.equal(getToolCallPresentation({ ...found, output: '{"matches":[null]}' }).discoveryPreview, null)
assert.equal(getToolCallPresentation({ ...found, output: '{"matches":[]}' }).discoveryPreview.content, i18n.t("chat.agent.toolResults.noMatches"))
assert.equal(
  getToolCallSummary(fileRead),
  `${i18n.t("chat.agent.lineRange")} 1–100`
)
assert.equal(
  getToolCallPresentation({ ...fileRead, output: "", status: "running" }).summary,
  null,
  "the collapsed row must not repeat a target already present in its title"
)
assert.equal(
  getToolCallSummary({
    id: "tool-unknown",
    name: "unknown_tool",
    input: "plain   streaming input",
    output: "",
    status: "running",
  }),
  "plain streaming input"
)
{
  const search = getToolCallPresentation({
    id: "tool-search",
    name: "web_search",
    input: JSON.stringify({ query: "latest agent runtime" }),
    output: "",
    status: "running",
  })
  assert.equal(search.action?.kind, "webSearch")
  assert.equal(search.action?.target, "latest agent runtime")
  assert.equal(search.summary, null)
}
assert.equal(
  getToolCallSummary({
    id: "tool-terminal-history",
    name: "terminal",
    input: JSON.stringify({ command: "read", session_id: "session-1" }),
    output: JSON.stringify({
      start_line: 1,
      end_line: 77,
      exit_code: null,
      stdout: "first terminal line\nsecond terminal line",
      output_tail: "second terminal line",
    }).repeat(2),
    status: "succeeded",
  }),
  null,
  "captured stdout must not be substituted for the action or an unknown exit status"
)
assert.equal(
  getToolCallSummary({
    id: "tool-incomplete",
    name: "exec_command",
    input: '{"command":"npm run',
    output: "",
    status: "running",
  }),
  null,
  "partial JSON must degrade safely until the canonical arguments are complete"
)
assert.equal(
  getToolCallSummary({
    ...runningCommand,
    status: "failed",
    output: JSON.stringify({ result: "permission denied" }),
  }),
  "permission denied"
)
assert.equal(
  getToolCallSummary({
    ...fileRead,
    status: "cancelled",
    output: JSON.stringify({ error: "cancelled by user" }),
  }),
  "cancelled by user"
)
const repeatedArtifactOutput = JSON.stringify({
  workspace_id: "workspace-1",
  object_id: "object-1",
  version_id: "version-1",
  path: "reports/result.md",
  mime_type: "text/markdown",
  size_bytes: 42,
}).repeat(2)
// Action/target are stable facts of the call, independent of output content.
const completedCommand = {
  ...runningCommand, status: "succeeded",
  output: JSON.stringify({ status: "exited", exit_code: 0, stdout: '<a href="x">RAW_HTML</a>', command: "different result text" }),
}
assert.equal(getToolCallTitle(completedCommand), getToolCallTitle(runningCommand))
assert.doesNotMatch(getToolCallSummary(completedCommand), /RAW_HTML|different result/)
assert.equal(getToolCallPresentation(completedCommand).successLabel, i18n.t("chat.agent.toolResults.returned"))
const observing = {
  id: "observe", name: "terminal", status: "succeeded",
  input: JSON.stringify({ command: "read", session_id: "handle" }),
  output: JSON.stringify({ command: "cargo test", status: "running", exit_code: null, stdout: "arbitrary output" }),
}
assert.match(getToolCallTitle(observing), /cargo test/)
assert.match(getToolCallTitle(observing), new RegExp(i18n.t("chat.agent.toolTitles.readTerminal")))
assert.equal(getToolCallSummary(observing), i18n.t("chat.agent.terminalRunning"))
assert.equal(observing.status, "succeeded", "process display must not mutate canonical tool settlement")
assert.equal(getToolCallPresentation({ ...observing, output: JSON.stringify({ status: "exited", exit_code: 2 }) }).summaryTone, "error")
assert.equal(getToolCallSummary({ ...observing, output: JSON.stringify({ status: "exited", exit_code: null }) }), i18n.t("chat.agent.toolResults.missingExitCode"))
const workspaceRead = {
  id: "ws-read", name: "workspace", status: "succeeded",
  input: JSON.stringify({ command: "read", path: "system/memory/project.md" }),
  output: JSON.stringify({ window: { start_line: 3, end_line: 20, next_offset: 21, truncated: true }, content: "PRIVATE_BODY" }),
}
assert.match(getToolCallTitle(workspaceRead), /system\/memory\/project.md/)
assert.match(getToolCallSummary(workspaceRead), /3–20/)
assert.match(getToolCallSummary(workspaceRead), new RegExp(i18n.t("chat.agent.toolResults.more")))
assert.match(getToolCallSummary(workspaceRead), new RegExp(i18n.t("chat.agent.toolResults.truncated")))
assert.doesNotMatch(getToolCallSummary(workspaceRead), /PRIVATE_BODY/)
const throughNavigation = {
  ...workspaceRead, name: "tools",
  input: JSON.stringify({ command: "call", name: "workspace.read", arguments: { path: "system/memory/project.md" } }),
  output: JSON.stringify({ name: "workspace.read", result: JSON.parse(workspaceRead.output), selection: {} }),
}
assert.deepEqual(getToolCallPresentation(throughNavigation), getToolCallPresentation(workspaceRead), "navigation must present the actual operation using the same projection")
const terminalThroughNavigation = {
  ...observing, name: "tools",
  input: JSON.stringify({ command: "call", name: "terminal", arguments: { command: "read", session_id: "handle" } }),
  output: JSON.stringify({ name: "terminal", result: JSON.parse(observing.output) }),
}
assert.deepEqual(getToolCallPresentation(terminalThroughNavigation), getToolCallPresentation(observing))
assert.deepEqual(getToolCallPresentation({
  ...terminalThroughNavigation,
  input: JSON.stringify({ command: "call", name: "remote-sandbox::terminal.read", arguments: { session_id: "handle" } }),
  output: JSON.stringify({ name: "terminal.read", result: JSON.parse(observing.output) }),
}), getToolCallPresentation(observing), "current qualified discovery IDs must use the canonical returned operation name")
for (const name of ["remote-sandbox::terminal.read", "Terminal.Read", "external-tools::terminal.read"]) {
  const presentation = getToolCallPresentation({
    ...terminalThroughNavigation, status: "pending", output: "",
    input: JSON.stringify({ command: "call", name, arguments: { session_id: "handle" } }),
  })
  assert.equal(Boolean(presentation.terminalCommand), !name.startsWith("external-tools::"))
  if (presentation.terminalCommand) assert.doesNotMatch(presentation.title, /handle/)
}
const deniedTerminalList = getToolCallPresentation({
  ...terminalThroughNavigation, status: "failed", output: "PERMISSION_DENIED",
  input: JSON.stringify({ command: "call", name: "remote-sandbox::terminal.list", arguments: {} }),
})
assert.equal(deniedTerminalList.title, i18n.t("chat.agent.toolTitles.listTerminals"))
assert.equal(deniedTerminalList.terminalCommand?.error, "PERMISSION_DENIED")
const trueFileWindow = { start_line: 1, end_line: 1, returned_lines: 1, total_lines: 1, truncated: false, line_truncated: false, next_offset: null }
const jsonFile = { ...fileRead, output: `${JSON.stringify({ start_line: 500, end_line: 999, truncated: true, next_cursor: "fake" })}\n\n[read_file metadata] ${JSON.stringify(trueFileWindow)}` }
assert.equal(getToolCallSummary(jsonFile), `${i18n.t("chat.agent.lineRange")} 1–1`, "file JSON contents are not execution metadata")
assert.equal(getToolCallSummary({ ...jsonFile, output: '{"start_line":500,"end_line":999,"truncated":true}' }), null, "missing footer cannot promote JSON body fields")
assert.equal(getToolCallSummary({ ...jsonFile, output: `body\n\n[read_file metadata] ${JSON.stringify({ ...trueFileWindow, returned_lines: 99 })}` }), null, "invalid footer cannot establish range facts")
assert.equal(getToolCallSummary({
  ...jsonFile, name: "tools",
  input: JSON.stringify({ command: "call", name: "sandbox::read_file", arguments: { path: "src/app.ts" } }),
  output: JSON.stringify({ name: "read_file", result: jsonFile.output }),
}), getToolCallSummary(jsonFile))
assert.equal(getToolCallSummary({
  ...completedCommand,
  output: JSON.stringify({ status: "exited", exit_code: 0, stdout: "ok\n", next_cursor: 3, truncated: false }),
}), `${i18n.t("chat.agent.exitCode")} 0`, "a terminal byte cursor is not a has-more page token")
assert.match(getToolCallSummary({ ...observing, output: JSON.stringify({ status: "unknown", recovery_action: "observe", session_id: "handle" }) }), new RegExp(i18n.t("chat.agent.toolResults.observationPending")))
for (const [command, expected] of [["read", "readTerminal"], ["input", "inputTerminal"], ["stop", "stopTerminal"]]) {
  assert.match(getToolCallTitle({ ...observing, input: JSON.stringify({ command, session_id: "handle", chars: "hello" }) }), new RegExp(i18n.t(`chat.agent.toolTitles.${expected}`)))
}
for (const chars of [undefined, ""]) {
  assert.match(getToolCallTitle({ ...observing, input: JSON.stringify({ command: "input", session_id: "handle", chars }) }), new RegExp(i18n.t("chat.agent.toolTitles.waitTerminal")))
}
const search = {
  id: "ws-search", name: "workspace", status: "succeeded",
  input: JSON.stringify({ command: "search", query: "cache", path: "docs" }),
  output: JSON.stringify({ matches: ["a", "b"], total: 9999, next_cursor: "next" }),
}
assert.match(getToolCallTitle(search), /cache · docs/)
assert.equal(getToolCallSummary(search), `${i18n.t("chat.agent.toolResults.returnedItems", { count: 2 })} · ${i18n.t("chat.agent.toolResults.more")}`, "a page count must not claim to be the full total")
assert.match(getToolCallSummary({ ...workspaceRead, input: JSON.stringify({ command: "write", path: "notes.md" }), output: '{"version_no":3}' }), /3/)
assert.match(getToolCallTitle({ ...runningCommand, name: "apply_patch", input: JSON.stringify({ input: "*** Begin Patch\n*** Update File: src/app.ts\n@@\n-a\n+b\n*** End Patch" }) }), /src\/app.ts/)
assert.equal(getToolCallTitle({ ...fileRead, name: "workspace_list_spaces" }), "workspace_list_spaces", "obsolete names remain unknown, with no friendly alias")
const unknownWithOutput = { ...fileRead, name: "plugin.action", input: '{"query":"find docs"}', output: 'RAW_RESULT_FRAGMENT' }
assert.equal(getToolCallSummary(unknownWithOutput), "find docs")
assert.equal(getToolCallTitle(unknownWithOutput), "plugin.action")
assert.equal(getToolCallSummary({ ...unknownWithOutput, input: '{"command":"inspect","path":"docs"}' }), "inspect · docs")
assert.deepEqual(
  parseLeadingJsonObject(repeatedArtifactOutput),
  JSON.parse(repeatedArtifactOutput.slice(0, repeatedArtifactOutput.length / 2))
)
const rawPublication = { id: "tool-artifact", name: "publish_sandbox_file", input: "", output: repeatedArtifactOutput, status: "succeeded" }
assert.deepEqual(extractWorkspaceArtifacts(rawPublication), [], "output text alone cannot establish a published artifact")
const oldWorkspace = "df775cd2-f9db-4bae-ae93-df5620612b76"
const oldObject = "eb02628c-3059-4700-869b-bd0aede33e84"
const oldVersion = "ff20b8bf-37ac-4b45-a10c-2a1614b08a8c"
function legacyReference(version) {
  return workspaceResultReference({ ...rawPublication, output: JSON.stringify({ workspace_id: oldWorkspace, object_id: oldObject, path: "notes.md", version_id: version }) })
}
assert.deepEqual(legacyReference(null), { workspaceId: oldWorkspace, objectId: oldObject, versionId: undefined, pinned: false })
assert.deepEqual(legacyReference(oldVersion), { workspaceId: oldWorkspace, objectId: oldObject, versionId: oldVersion, pinned: true })
assert.equal(legacyReference("invalid"), null)
const recordedChanges = [
  { action: "write_file", workspace_id: "workspace-1", object_id: "object-1", version_id: "version-1",
    path: "reports/result.md", write_base: { kind: "version", version_id: "before" } },
  { action: "write_file", workspace_id: "workspace-1", object_id: "old", path: "historical.md" },
]
for (const status of ["succeeded", "failed", "outcome_unknown", "cancelled"]) {
  const projected = buildToolView(createEmptyAgentPane(), { event: "tool.result", metadata: { settlement_status: status, workspace_changes: recordedChanges } }, () => "tool-artifact", () => "arbitrary-provider.write")
  const artifacts = extractWorkspaceArtifacts(projected.tool)
  assert.equal(artifacts.length, status === "succeeded" ? 2 : 0)
  if (artifacts.length) {
    assert.equal(artifacts[0].artifactId, "workspace-1:object-1:version-1")
    assert.deepEqual(artifacts[0].writeBase, { kind: "version", versionId: "before" })
    assert.equal(artifacts[1].versionId, null)
    assert.equal(artifacts[1].writeBase, null)
  }
}

function event(seq, kind, content = null, metadata = {}, scope = "main") {
  return {
    run_id: runId,
    seq,
    ts_ms: seq,
    stream: "chat",
    event: kind,
    scope,
    content,
    metadata: {
      schema_version: 1,
      conversation_id: conversationId,
      conversation_run_id: runId,
      ...metadata,
    },
  }
}

const resumedCanonicalMessages = [
  {
    role: "assistant",
    messageType: "output",
    content: "我会查询三个来源。",
  },
  {
    role: "tool_call",
    messageType: "tool_call",
    content: "",
    metadata: {
      tool_calls: [1, 2, 3].map((index) => ({
        id: `search-${index}`,
        name: "web_search",
        input: { query: `agents ${index}` },
      })),
    },
  },
  ...[1, 2, 3].map((index) => ({
      role: "tool",
      messageType: "tool_result",
      content: `provider ${index} returned 502`,
      metadata: {
        tool_call_id: `search-${index}`,
        tool_name: "web_search",
        settlement_status: "failed",
        success: false,
      },
    })),
  {
    role: "assistant",
    messageType: "output",
    content: "搜索服务暂时不可用。",
  },
]
assert.equal(hasCanonicalAssistantOutput(resumedCanonicalMessages), true)
let resumedEntry
canonicalMessagesToGatewayEvents(resumedCanonicalMessages, {
    stream: "resume",
    phase: "resume",
    defaultRunId: runId,
    conversationId,
    tsMs: 1,
}).forEach((projected) => {
  resumedEntry = projectConversationOutputEvent(resumedEntry, projected, runId)
})
const resumedBlocks = getPaneBlocks(resumedEntry.pane)
assert.equal(resumedBlocks.filter((block) => block.type === "tool").length, 3)
assert.deepEqual(
  Object.values(resumedEntry.pane.tools).map((tool) => tool.status),
  ["failed", "failed", "failed"]
)
assert.deepEqual(
  resumedBlocks
    .filter((block) => block.type === "text")
    .map((block) => block.content),
  ["我会查询三个来源。", "搜索服务暂时不可用。"],
  "tool failures must remain structural tool output instead of assistant Markdown"
)

const reusedCallMessages = [
  {
    role: "tool_call",
    messageType: "tool_call",
    content: "",
    metadata: { tool_call_id: "reused", tool_name: "web_search", full_arguments: "{}" },
  },
  {
    role: "tool",
    messageType: "tool_result",
    content: "first",
    metadata: { tool_call_id: "reused", tool_name: "web_search", settlement_status: "succeeded" },
  },
  {
    role: "tool_call",
    messageType: "tool_call",
    content: "",
    metadata: { tool_call_id: "reused", tool_name: "web_search", full_arguments: "{}" },
  },
  {
    role: "tool",
    messageType: "tool_result",
    content: "second",
    metadata: { tool_call_id: "reused", tool_name: "web_search" },
  },
]
let reusedCallEntry
canonicalMessagesToGatewayEvents(reusedCallMessages, {
  stream: "resume",
  phase: "resume",
  defaultRunId: runId,
  conversationId,
  tsMs: 1,
}).forEach((projected) => {
  reusedCallEntry = projectConversationOutputEvent(reusedCallEntry, projected, runId)
})
assert.equal(
  getPaneBlocks(reusedCallEntry.pane).filter((block) => block.type === "tool").length,
  2,
  "cross-batch protocol ID reuse must retain two occurrence-keyed tool cards"
)
assert.deepEqual(
  Object.values(reusedCallEntry.pane.tools).map((tool) => tool.status),
  ["succeeded", "failed"],
  "missing typed settlement must fail closed"
)

const canonicalToolCallWithAssistantParts = canonicalMessagesToGatewayEvents([
  {
    role: "tool_call",
    messageType: "tool_call",
    content: "I found one source.",
    metadata: {
      canonical_message: {
        role: "Assistant",
        content: "I found one source.",
        reasoning_content: "Inspecting the source.",
        tool_calls: [{ id: "search-with-text", name: "web_search", input: { query: "agents" } }],
        extra_fields: {
          scope: "sub",
          subagent_id: "researcher-1",
          web_view: { renderer: "fallback", node_id: "search-view" },
        },
      },
    },
  },
], {
  stream: "resume",
  phase: "resume",
  defaultRunId: runId,
  conversationId,
  tsMs: 1,
})
assert.deepEqual(
  canonicalToolCallWithAssistantParts.map((item) => item.event),
  ["model.reasoning.delta", "assistant.snapshot", "tool.call.completed"],
  "a canonical assistant tool-call message must preserve reasoning, body, and calls"
)
assert.equal(canonicalToolCallWithAssistantParts[1].content, "I found one source.")
assert.equal(canonicalToolCallWithAssistantParts[1].scope, "sub")
assert.equal(canonicalToolCallWithAssistantParts[1].metadata.subagent_id, "researcher-1")
assert.equal(
  canonicalToolCallWithAssistantParts.filter((item) => item.metadata.web_view).length,
  1,
  "one canonical message must project its declared Web node exactly once"
)
assert.equal(
  canonicalToolCallWithAssistantParts.find((item) => item.metadata.web_view)
    .metadata.web_view.node_id,
  "search-view"
)
assert.equal(
  hasCanonicalAssistantOutput([{
    role: "tool_call",
    messageType: "tool_call",
    content: "I found one source.",
  }]),
  true,
  "tool-call assistant body must suppress the legacy response.output fallback"
)

const malformedToolCallEvents = canonicalMessagesToGatewayEvents([{
  role: "tool_call",
  messageType: "tool_call",
  content: "",
  metadata: {},
}], {
  stream: "history",
  phase: "history",
  defaultRunId: runId,
  conversationId,
  tsMs: 1,
})
assert.equal(malformedToolCallEvents.length, 1)
assert.equal(malformedToolCallEvents[0].event, "tool.call.completed")
assert.equal(malformedToolCallEvents[0].metadata.settlement_status, "outcome_unknown")
assert.equal(malformedToolCallEvents[0].metadata.success, false)

const productionHistoryReasoning = "The user asked for one question."
const reconciledProductionHistory = canonicalMessagesToGatewayEvents([
  {
    role: "assistant",
    messageType: "output",
    content: `<think>${productionHistoryReasoning}</think>`,
    reasoningContent: productionHistoryReasoning,
    metadata: { tool_call_id: "ask-1", scope: "run::segment:1" },
  },
  {
    role: "assistant",
    messageType: "tool_call",
    content: "",
    metadata: {
      tool_call_id: "ask-1",
      tool_name: "request_user_input",
      full_arguments: "{\"questions\":[]}",
      transcript_occurrence_id: "ask-1#1",
      reasoning_content: productionHistoryReasoning,
      canonical_message: {
        content: "",
        reasoning_content: productionHistoryReasoning,
        tool_calls: [{ id: "ask-1", name: "request_user_input", input: { questions: [] } }],
      },
    },
  },
], {
  stream: "history",
  phase: "history",
  defaultRunId: runId,
  conversationId,
  tsMs: 1,
})
assert.equal(
  reconciledProductionHistory.filter((item) => item.event === "model.reasoning.delta").length,
  1,
  "process and canonical views of one model batch must share one reasoning block"
)
assert.equal(
  reconciledProductionHistory.filter((item) => item.event === "tool.call.completed").length,
  1,
  "an occurrence-expanded history call must not expand its canonical batch again"
)
assert.equal(
  reconciledProductionHistory.find((item) => item.event === "tool.call.completed")
    .metadata.transcript_occurrence_id,
  "ask-1#1",
  "persisted occurrence identity must not depend on the page boundary"
)
assert.equal(
  reconciledProductionHistory.some((item) => item.content?.startsWith("tool=")),
  false,
  "legacy tool envelopes must never become assistant content"
)

const cachedLegacyEnvelope = canonicalMessagesToGatewayEvents([{
  role: "assistant",
  messageType: "tool_call",
  content: "tool=request_user_input call_id=ask-old\n{\"questions\":[]}",
  metadata: {
    tool_call_id: "ask-old",
    tool_name: "request_user_input",
    transcript_occurrence_id: "ask-old#1",
    canonical_message: {
      content: "",
      tool_calls: [{ id: "ask-old", name: "request_user_input", input: { questions: [] } }],
    },
  },
}], {
  stream: "history",
  phase: "history",
  defaultRunId: runId,
  conversationId,
  tsMs: 1,
})
assert.equal(
  cachedLegacyEnvelope.some((item) => item.event === "assistant.snapshot"),
  false,
  "an occurrence-expanded cache row must only trust canonical assistant content"
)

const repeatedProtocolId = canonicalMessagesToGatewayEvents([1, 2].map((occurrence) => ({
  role: "assistant",
  messageType: "tool_call",
  content: "",
  metadata: {
    tool_call_id: "reused-call",
    tool_name: "web_search",
    transcript_occurrence_id: `reused-call#${occurrence}`,
    canonical_message: {
      content: "",
      tool_calls: [{ id: "reused-call", name: "web_search", input: { query: occurrence } }],
    },
  },
})), {
  stream: "history",
  phase: "history",
  defaultRunId: runId,
  conversationId,
  tsMs: 1,
})
assert.deepEqual(
  repeatedProtocolId.map((item) => item.metadata.transcript_occurrence_id),
  ["reused-call#1", "reused-call#2"],
  "persisted occurrence identities remain distinct across pages"
)

const expandedParallelHistory = canonicalMessagesToGatewayEvents(["parallel-1", "parallel-2"].map(
  (callId) => ({
    role: "assistant",
    messageType: "tool_call",
    content: "",
    metadata: {
      tool_call_id: callId,
      tool_name: "web_search",
      transcript_occurrence_id: `${callId}#1`,
      tool_calls: [
        { id: "parallel-1", name: "web_search", input: { query: "one" } },
        { id: "parallel-2", name: "web_search", input: { query: "two" } },
      ],
    },
  })
), {
  stream: "history",
  phase: "history",
  defaultRunId: runId,
  conversationId,
  tsMs: 1,
})
assert.deepEqual(
  expandedParallelHistory
    .filter((item) => item.event === "tool.call.completed")
    .map((item) => item.metadata.tool_call_id),
  ["parallel-1", "parallel-2"],
  "occurrence-expanded parallel history must retain exactly two calls"
)

const singleResumeCall = canonicalMessagesToGatewayEvents([{
  role: "assistant",
  messageType: "tool_call",
  content: "",
  metadata: {
    tool_call_id: "resume-ask-1",
    tool_name: "request_user_input",
    tool_calls: [{
      id: "resume-ask-1",
      name: "request_user_input",
      input: { questions: [{ id: "style", question: "How?", options: [] }] },
    }],
  },
}], {
  stream: "resume",
  phase: "resume",
  defaultRunId: runId,
  conversationId,
  tsMs: 1,
})
assert.deepEqual(
  JSON.parse(singleResumeCall[0].metadata.full_arguments),
  { questions: [{ id: "style", question: "How?", options: [] }] },
  "a single resume call with a direct ID must retain tool_calls[0].input"
)

const identityReasoningMessages = [
  {
    role: "assistant",
    messageType: "output",
    content: "",
    reasoningContent: "same",
    metadata: { tool_call_id: "identity-1", subagent_id: "child-1" },
  },
  {
    role: "assistant",
    messageType: "output",
    content: "",
    reasoningContent: "same",
    metadata: { tool_call_id: "identity-1" },
  },
  {
    role: "assistant",
    messageType: "tool_call",
    content: "",
    reasoningContent: "same\n",
    metadata: {
      tool_call_id: "identity-1",
      tool_name: "web_search",
      transcript_occurrence_id: "identity-1#1",
      full_arguments: "{}",
    },
  },
]
const identityReasoningEvents = canonicalMessagesToGatewayEvents(
  identityReasoningMessages,
  {
    stream: "history",
    phase: "history",
    defaultRunId: runId,
    conversationId,
    tsMs: 1,
  }
).filter((item) => item.event === "model.reasoning.delta")
assert.equal(
  identityReasoningEvents.length,
  2,
  "main and subagent reasoning identities must remain independent while one batch reconciles"
)
assert.deepEqual(
  identityReasoningEvents.map((item) => item.metadata.subagent_id ?? "main"),
  ["child-1", "main"]
)

const repeatedUnidentifiedReasoning = canonicalMessagesToGatewayEvents([1, 2].map(() => ({
  role: "assistant",
  messageType: "output",
  content: "",
  reasoningContent: "legitimately repeated",
  metadata: {},
})), {
  stream: "history",
  phase: "history",
  defaultRunId: runId,
  conversationId,
  tsMs: 1,
})
assert.equal(
  repeatedUnidentifiedReasoning.filter((item) => item.event === "model.reasoning.delta").length,
  2,
  "reasoning without a shared canonical identity must never be deduplicated by text"
)

const reusedReasoningCallId = canonicalMessagesToGatewayEvents([
  {
    role: "assistant", messageType: "output", content: "",
    reasoningContent: "same", metadata: { tool_call_id: "reuse-reasoning" },
  },
  {
    role: "tool", messageType: "tool_result", content: "first",
    metadata: { tool_call_id: "reuse-reasoning", settlement_status: "succeeded" },
  },
  {
    role: "assistant", messageType: "output", content: "",
    reasoningContent: "same", metadata: { tool_call_id: "reuse-reasoning" },
  },
], {
  stream: "history",
  phase: "history",
  defaultRunId: runId,
  conversationId,
  tsMs: 1,
})
assert.equal(
  reusedReasoningCallId.filter((item) => item.event === "model.reasoning.delta").length,
  2,
  "a settled protocol call ID may be reused by a later reasoning batch"
)

const userInputQuestions = [
  {
    id: "topic",
    header: "Topic",
    question: "Which task?",
    options: [{ label: "Code", description: "Implement a change." }],
  },
]
const userInputNeed = {
  kind: "user_input",
  need_id: "tool-user-input",
  questions: userInputQuestions,
}
const userInputCall = event(90, "tool.call.completed", null, {
  tool_call_id: "tool-user-input",
  tool_name: "request_user_input",
  full_arguments: JSON.stringify({ questions: userInputQuestions }),
})
const userInputResult = event(
  91,
  "tool.result",
  JSON.stringify({ status: "waiting", blocking_need: userInputNeed }),
  {
    tool_call_id: "tool-user-input",
    tool_name: "request_user_input",
  }
)
const canonicalUserInputCall = event(92, "tool.call.completed", null, {
  tool_call_id: "tool-user-input",
  tool_name: "request_user_input",
  full_arguments: JSON.stringify({ questions: userInputQuestions }),
  event_provenance: "canonical_transcript_finalizer",
})
const canonicalUserInputResult = event(
  93,
  "tool.result",
  JSON.stringify({ status: "waiting", blocking_need: userInputNeed }),
  {
    tool_call_id: "tool-user-input",
    tool_name: "request_user_input",
    event_provenance: "canonical_transcript_finalizer",
  }
)
const awaitingUserInput = event(94, "run.awaiting_human", null, {
  pending_need: userInputNeed,
  run_state: "awaiting_human",
})

let userInputEntry = projectConversationOutputEvent(undefined, userInputCall, runId)
const userInputBlockId = userInputEntry.pane.blockOrder[0]
for (const userInputEvent of [
  userInputResult,
  canonicalUserInputCall,
  canonicalUserInputResult,
  awaitingUserInput,
]) {
  const need = userInputNeedFromEvent(userInputEvent)
  userInputEntry = need
    ? projectConversationUserInputNeed(userInputEntry, userInputEvent, need)
    : projectConversationOutputEvent(userInputEntry, userInputEvent, runId)
}
assert.equal(userInputEntry.pane.blockOrder.length, 1)
assert.equal(userInputEntry.pane.blockOrder[0], userInputBlockId)
assert.equal(userInputEntry.pane.tools["tool-user-input"].status, "waiting")

const restoredUserInputEntries = reconcilePendingUserInput(
  mapConversationMessagesToEntries([
    {
      id: "user-input-call-history",
      conversation_id: conversationId,
      run_id: runId,
      role: "assistant",
      message_type: "tool_call",
      content: "",
      metadata_json: userInputCall.metadata,
      created_at: "2026-08-30T00:00:00Z",
      updated_at: "2026-08-30T00:00:00Z",
    },
    {
      id: "user-input-result-history",
      conversation_id: conversationId,
      run_id: runId,
      role: "tool",
      message_type: "tool_result",
      content: userInputResult.content,
      metadata_json: userInputResult.metadata,
      created_at: "2026-08-30T00:00:01Z",
      updated_at: "2026-08-30T00:00:01Z",
    },
  ]),
  {
    needId: "tool-user-input",
    questions: userInputQuestions,
    runId,
    sessionKey: null,
  }
)
assert.equal(restoredUserInputEntries.length, 1)
assert.equal(restoredUserInputEntries[0].role, "assistant")
assert.equal(
  restoredUserInputEntries[0].pane.tools["tool-user-input"].status,
  "waiting",
  "the authoritative current-run need must restore interactivity after refresh"
)

const answeredUserMessage = {
  id: "answer-message", conversation_id: conversationId, run_id: runId,
  role: "user", message_type: "input", content: "Code",
  metadata_json: { human_resolution: { kind: "user_input", need_id: "tool-user-input" } },
  created_at: "2026-08-30T00:00:02Z", updated_at: "2026-08-30T00:00:02Z",
  timeline_seq: 3, canonical_seq: 3, timeline_unit_id: "message:answer-message",
}
const canonicalQuestionEntries = restoredUserInputEntries.map((entry) => ({
  ...entry, id: "run:question", timelineSeq: 1, timelineUnitId: "run:question",
}))
const canonicalAnswerEntries = mapConversationMessagesToEntries([answeredUserMessage])
const answerTimeline = reduceConversationTimeline(canonicalQuestionEntries, {
  type: "canonical-patch", entries: canonicalAnswerEntries,
})
assert.equal(answerTimeline.length, 2)
assert.equal(answerTimeline[1].role, "user")
assert.equal(answerTimeline[1].content, "Code")
assert.equal(answerTimeline[0].pane.tools["tool-user-input"].responseMessageId, "message:answer-message")
assert.equal(answerTimeline[0].pane.tools["tool-user-input"].answer, undefined)
assert.equal(findAssistantEntryIdForRun(answerTimeline, runId), null,
  "resumed output must start after the human answer, even though the run id is unchanged")
const replayedAnswerTimeline = reduceConversationTimeline(answerTimeline, {
  type: "canonical-patch", entries: canonicalAnswerEntries,
})
assert.equal(replayedAnswerTimeline.length, 2, "replayed acknowledgements never duplicate the user bubble")
const paginatedAnswerTimeline = reduceConversationTimeline(canonicalAnswerEntries, {
  type: "prepend-history", entries: canonicalQuestionEntries,
})
assert.deepEqual(paginatedAnswerTimeline, answerTimeline,
  "loading the question after its answer must restore exactly the same receipt")
for (const unrelated of [
  { ...answeredUserMessage, metadata_json: {} },
  { ...answeredUserMessage, run_id: "different-run" },
  { ...answeredUserMessage, metadata_json: { human_resolution: { kind: "user_input", need_id: "different-need" } } },
]) {
  const timeline = reduceConversationTimeline(canonicalQuestionEntries, {
    type: "canonical-patch", entries: mapConversationMessagesToEntries([unrelated]),
  })
  assert.equal(timeline[0].pane.tools["tool-user-input"].responseMessageId, undefined,
    "ordinary input or a different need/run must never answer the nearest question")
}
const resumedLive = bindAssistantToHumanBoundary(createAssistantEntry("streaming", runId), canonicalAnswerEntries)
const oldQuestion = { ...canonicalQuestionEntries[0], canonicalMessageSeqEnd: 2 }
for (const action of ["prepend-history", "canonical-patch"]) {
  const merged = reduceConversationTimeline([...canonicalAnswerEntries, resumedLive], {
    type: action, entries: [oldQuestion],
  })
  assert(merged.some((entry) => entry.id === resumedLive.id),
    `${action} of an old question must not remove output after the answer`)
}
const confirmedContinuation = { ...resumedLive, id: resumedLive.timelineUnitId,
  canonicalMessageSeqEnd: 5, status: "done" }
const continuationHandoff = reduceConversationTimeline([...canonicalAnswerEntries, resumedLive], {
  type: "canonical-patch", entries: [oldQuestion, confirmedContinuation],
})
assert(!continuationHandoff.some((entry) => entry.id === resumedLive.id))
assert.equal(continuationHandoff.filter((entry) => entry.timelineUnitId === resumedLive.timelineUnitId).length, 1)
const operation = { conversationId: "A", runId: "R", executionEpoch: 2, generation: 7 }
assert(matchesConversationOperation(operation, { ...operation }))
for (const changed of [
  { conversationId: "B" }, { runId: "S" }, { executionEpoch: 3 }, { generation: 8 },
]) assert(!matchesConversationOperation(operation, { ...operation, ...changed }))
let resolveRecovery
let currentOperation = { ...operation }
let staleDeliveries = 0
const delayedRecovery = new Promise((resolve) => { resolveRecovery = resolve }).then(() => {
  if (matchesConversationOperation(operation, currentOperation)) staleDeliveries += 1
})
currentOperation = { ...operation, generation: 9 } // navigated away and back to A
resolveRecovery()
await delayedRecovery
assert.equal(staleDeliveries, 0, "an old same-conversation response cannot survive a new view generation")
let epochRuntime = reduceConversationRunRuntime(createConversationRunRuntime(conversationId), {
  type: "connect", runId, executionEpoch: 2,
})
const beforeStaleEpoch = epochRuntime
epochRuntime = reduceConversationRunRuntime(epochRuntime, { type: "event", event: event(999, "run.awaiting_human", null, {
  execution_epoch: 1, pending_need: userInputNeed,
}) })
assert.deepEqual({ ...epochRuntime, lastSeq: beforeStaleEpoch.lastSeq }, beforeStaleEpoch, "a previous epoch cannot re-open its question after resume acceptance")
assert.equal(epochRuntime.lastSeq, 999, "stale lifecycle still participates in ordered replay coverage")

let answeredCard
await act(async () => {
  answeredCard = TestRenderer.create(renderSpecializedTool({
    tool: answerTimeline[0].pane.tools["tool-user-input"], canRespondToUserInput: false,
  }))
})
assert.match(JSON.stringify(answeredCard.toJSON()), /已回答|Answered/)
assert.equal(answeredCard.root.findAll((node) => node.props.role === "radio").length, 0,
  "answered assistant card must not render selected-answer controls")
await act(async () => {
  answeredCard.update(renderSpecializedTool({
    tool: { ...answerTimeline[0].pane.tools["tool-user-input"], status: "waiting" },
    canRespondToUserInput: true,
  }))
})
assert.equal(answeredCard.root.findAll((node) => node.props.role === "radio").length, 0,
  "even an expanded answered card must not render the user's selected answer")
for (const needId of ["tool-user-input", "unrelated-need"]) {
  let questionTree
  await act(async () => {
    questionTree = TestRenderer.create(React.createElement(WebNodeList, {
      pane: restoredUserInputEntries[0].pane, canRespondToUserInput: true,
      activeHumanNeedId: needId, onSubmitUserInput: async () => {},
    }))
  })
  const radios = questionTree.root.findAll((node) => node.props.role === "radio" && node.type === "button")
  assert(radios.length > 0)
  assert.equal(radios[0].props.disabled, needId !== "tool-user-input",
    "only the exact authoritative pending need can enable an answer control")
  await act(async () => questionTree.unmount())
}
await act(async () => answeredCard.unmount())

const previousRunEntry = {
  ...restoredUserInputEntries[0],
  id: "assistant-previous-run",
  runId: "run-previous",
  pane: {
    ...restoredUserInputEntries[0].pane,
    tools: {
      ...restoredUserInputEntries[0].pane.tools,
      "tool-user-input": {
        ...restoredUserInputEntries[0].pane.tools["tool-user-input"],
        runId: "run-previous",
        status: "succeeded",
        responseMessageId: "previous-answer-message",
      },
    },
  },
}
const sameNeedIdAcrossRuns = reconcilePendingUserInput([previousRunEntry], {
  needId: "tool-user-input",
  questions: userInputQuestions,
  runId,
  sessionKey: null,
})
assert.equal(sameNeedIdAcrossRuns.length, 2)
assert.equal(
  sameNeedIdAcrossRuns[0].pane.tools["tool-user-input"].status,
  "succeeded",
  "a current pending need must not reactivate an older run with the same need id"
)
assert.equal(
  Object.values(sameNeedIdAcrossRuns[1].pane.tools).find(tool => tool.needId === "tool-user-input").runId,
  runId,
  "pending need identity is the run id and need id pair"
)

let reusedProtocolIdEntry
for (const repeatedToolEvent of [
  event(95, "tool.call.completed", null, {
    tool_call_id: "reused-call-id",
    transcript_occurrence_id: "reused-call-id#1",
    tool_name: "exec_command",
    full_arguments: "first",
  }),
  event(96, "tool.result", "first-result", {
    tool_call_id: "reused-call-id",
    transcript_occurrence_id: "reused-call-id#1",
    tool_name: "exec_command",
    status: "succeeded",
  }),
  event(97, "tool.call.completed", null, {
    tool_call_id: "reused-call-id",
    transcript_occurrence_id: "reused-call-id#2",
    tool_name: "exec_command",
    full_arguments: "second",
  }),
  event(98, "tool.result", "second-result", {
    tool_call_id: "reused-call-id",
    transcript_occurrence_id: "reused-call-id#2",
    tool_name: "exec_command",
    status: "succeeded",
  }),
]) {
  reusedProtocolIdEntry = projectConversationOutputEvent(
    reusedProtocolIdEntry,
    repeatedToolEvent,
    runId
  )
}
assert.deepEqual(reusedProtocolIdEntry.pane.blockOrder.length, 2)
assert.equal(reusedProtocolIdEntry.pane.tools["reused-call-id#1"].output, "first-result")
assert.equal(reusedProtocolIdEntry.pane.tools["reused-call-id#2"].output, "second-result")
assert.equal(
  reusedProtocolIdEntry.pane.tools["reused-call-id#2"].protocolId,
  "reused-call-id"
)

const duplicateTerminalPayload = JSON.stringify({
  session_id: "session-history",
  status: "exited",
  start_line: 1,
  end_line: 2,
  exit_code: 0,
  stdout: "done",
})
const liveTerminalCall = event(101, "tool.call.completed", null, {
  tool_call_id: "tool-terminal-replay",
  tool_name: "terminal",
  full_arguments: JSON.stringify({ command: "read", session_id: "session-history" }),
})
const liveTerminalResult = event(
  103,
  "tool.result",
  duplicateTerminalPayload.repeat(2),
  {
    tool_call_id: "tool-terminal-replay",
    tool_name: "terminal",
    status: "succeeded",
  }
)
const runningTerminalEntry = projectConversationOutputEvent(
  projectConversationOutputEvent(undefined, liveTerminalCall, runId),
  event(102, "tool.call.dispatched", null, { tool_call_id: "tool-terminal-replay", tool_name: "terminal" }),
  runId,
)
const liveTerminalBlockId = runningTerminalEntry.pane.blockOrder[0]
const liveTerminalEntry = projectConversationOutputEvent(
  runningTerminalEntry,
  liveTerminalResult,
  runId
)
assert.equal(
  liveTerminalEntry.pane.blockOrder[0],
  liveTerminalBlockId,
  "tool settlement must update the original canonical tool block"
)
const terminalHistoryEntries = mapConversationMessagesToEntries([
  {
    id: "terminal-call-history",
    conversation_id: conversationId,
    run_id: runId,
    role: "assistant",
    message_type: "tool_call",
    content: "",
    metadata_json: {
      scope: "main",
      tool_call_id: "tool-terminal-replay",
      tool_name: "terminal",
      full_arguments: JSON.stringify({ command: "read", session_id: "session-history" }),
    },
    created_at: "2026-08-22T00:00:00Z",
    updated_at: "2026-08-22T00:00:00Z",
  },
  {
    id: "terminal-result-history",
    conversation_id: conversationId,
    run_id: runId,
    role: "tool",
    message_type: "tool_result",
    content: duplicateTerminalPayload.repeat(2),
    metadata_json: {
      scope: "main",
      tool_call_id: "tool-terminal-replay",
      tool_name: "terminal",
      status: "succeeded",
    },
    created_at: "2026-08-22T00:00:01Z",
    updated_at: "2026-08-22T00:00:01Z",
  },
])
assert.equal(terminalHistoryEntries.length, 1)
assert.equal(terminalHistoryEntries[0].role, "assistant")
const liveTerminalTool = liveTerminalEntry.pane.tools["tool-terminal-replay"]
const historyTerminalTool =
  terminalHistoryEntries[0].role === "assistant"
    ? terminalHistoryEntries[0].pane.tools["tool-terminal-replay"]
    : null
assert.ok(liveTerminalTool && historyTerminalTool)
assert.equal(
  getToolCallSummary(historyTerminalTool),
  getToolCallSummary(liveTerminalTool),
  "history replay and live projection must derive the same terminal summary"
)

const canonicalWatermarkEntries = mapConversationMessagesToEntries([
  {
    id: "canonical-final-output",
    conversation_id: conversationId,
    run_id: "terminal-watermark-run",
    definition_fingerprint: "sha256:candidate-v1",
    agent_id: "default",
    model_profile_id: "glm-5.3",
    sandbox_environment_id: "sandbox-alpha",
    run_started_at: "2026-08-22T00:00:00Z",
    run_completed_at: "2026-08-22T00:00:02.250Z",
    run_duration_ms: 2250,
    role: "assistant",
    message_type: "output",
    content: "final body",
    metadata_json: {},
    timeline_seq: 82,
    timeline_unit_id: "run:terminal-watermark-run:anchor:82",
    canonical_seq: 83,
    created_at: "2026-08-22T00:00:02Z",
    updated_at: "2026-08-22T00:00:02Z",
  },
])
assert.equal(canonicalWatermarkEntries.length, 1)
assert.equal(canonicalWatermarkEntries[0].role, "assistant")
assert.equal(
  canonicalWatermarkEntries[0].canonicalMessageSeqEnd,
  83,
  "history projection must retain canonical message identity for terminal handoff"
)
assert.equal(canonicalWatermarkEntries[0].timelineSeq, 82)
assert.equal(
  canonicalWatermarkEntries[0].definitionFingerprint,
  "sha256:candidate-v1",
  "history projection must retain the exact Definition that produced the answer"
)
assert.equal(canonicalWatermarkEntries[0].agentId, "default")
assert.equal(canonicalWatermarkEntries[0].modelProfileId, "glm-5.3")
assert.equal(
  canonicalWatermarkEntries[0].sandboxEnvironmentId,
  "sandbox-alpha"
)
assert.equal(canonicalWatermarkEntries[0].runStartedAt, "2026-08-22T00:00:00Z")
assert.equal(
  canonicalWatermarkEntries[0].runCompletedAt,
  "2026-08-22T00:00:02.250Z"
)
assert.equal(canonicalWatermarkEntries[0].runDurationMs, 2250)
assert.equal(
  canonicalWatermarkEntries[0].id,
  "run:terminal-watermark-run:anchor:82",
  "history must retain the server-owned timeline unit identity"
)

const legacyAnswer = {
  ...createAssistantEntry("done", "legacy-answer-run"),
  id: "legacy-answer",
  pane: {
    ...createAssistantEntry("done").pane,
    blockOrder: ["legacy-answer-text"],
    blocks: {
      "legacy-answer-text": {
        id: "legacy-answer-text",
        type: "text",
        content: "legacy body",
      },
    },
  },
}
const answerListProps = {
  entries: [legacyAnswer, canonicalWatermarkEntries[0]],
  onInspectRun() {},
  modelDisplayNames: { "glm-5.3": "GLM 5.3" },
  sandboxDisplayNames: { "sandbox-alpha": "开发 Sandbox" },
  hasOlderEntries: false,
  isLoadingOlderEntries: false,
  olderEntriesError: null,
  isLoadingInitial: false,
  showScrollToBottom: false,
  scrollViewportRef: { current: null },
  onViewportScroll() {},
  onLoadOlderConversationMessagesPage() {},
  onScrollToBottomClick() {},
  onStreamingContentProgress() {},
  onApproveApproval() {},
  onRejectApproval() {},
  activeHumanRunId: null,
  async onSubmitUserInput() {},
  isFullScreen: false,
  trialVerdict: {
    entryId: canonicalWatermarkEntries[0].id,
    busyAction: null,
    canAccept: true,
    canRollback: true,
    onAccept() {},
    onRollback() {},
  },
}
let answerFooterTree
await act(async () => {
  answerFooterTree = TestRenderer.create(
    React.createElement(ChatMessageList, answerListProps)
  )
})
assert.equal(
  answerFooterTree.root.findAll(
    (node) => node.props["data-assistant-answer-footer"] !== undefined
  ).length,
  2,
  "each completed text answer must render exactly one footer"
)
assert.equal(
  answerFooterTree.root.findAll(
    (node) => node.props["data-answer-run-metadata"] !== undefined
  ).length,
  0,
  "run metadata stays collapsed until the user requests it"
)
assert.equal(
  answerFooterTree.root.findAll(
    (node) =>
      node.type === "button" && node.props["aria-label"] === "复制"
  ).length,
  2
)
assert.equal(
  answerFooterTree.root.findAll(
    (node) =>
      node.type === "button" &&
      node.props["aria-label"] === "保留生成这条回答的 Agent 版本"
  ).length,
  1,
  "only the eligible trial answer gets an accept action"
)
assert.equal(
  answerFooterTree.root.findAll(
    (node) =>
      node.type === "button" &&
      node.props["aria-label"] === "恢复到生成这条回答之前的 Agent 版本"
  ).length,
  1,
  "only the eligible trial answer gets a rollback action"
)
assert.equal(answerFooterTree.root.findAll((node) => node.type === "button" && node.props["aria-label"] === "在轨迹中查看").length, 0,
  "a reply footer does not duplicate trajectory navigation")
assert.equal(answerFooterTree.root.findAll((node) => node.type === "button" && node.props["aria-label"] === "回答信息").length, 1,
  "only answers with provenance expose a details action")
assert.doesNotMatch(
  JSON.stringify(answerFooterTree.toJSON()),
  /GLM 5\.3|glm-5\.3|sandbox-alpha/,
  "model and sandbox metadata stay behind the answer details action"
)
await act(async () => answerFooterTree.unmount())

const trialProjection = {
  trial_binding: {
    mode: "trial",
    active_fingerprint: "sha256:candidate-v1",
    updated_at: "2026-08-22T00:00:05Z",
  },
}
const oldCandidateAnswer = {
  ...createAssistantEntry("done", "old-candidate-run"),
  id: "old-candidate-answer",
  definitionFingerprint: "sha256:candidate-v1",
  createdAt: "2026-08-22T00:00:04Z",
  pane: {
    ...createAssistantEntry("done").pane,
    blockOrder: ["old-answer"],
    blocks: {
      "old-answer": { id: "old-answer", type: "text", content: "old answer" },
    },
  },
}
assert.equal(
  findEligibleTrialAnswer([oldCandidateAnswer], trialProjection),
  null,
  "restarting the same candidate trial must not make an earlier generation eligible"
)
const currentCandidateAnswer = {
  ...oldCandidateAnswer,
  id: "current-candidate-answer",
  createdAt: "2026-08-22T00:00:06Z",
}
assert.equal(
  findEligibleTrialAnswer(
    [oldCandidateAnswer, currentCandidateAnswer],
    trialProjection
  )?.id,
  "current-candidate-answer",
  "only an answer produced after the current trial boundary is eligible"
)

const sameRunMultipleUnits = mapConversationMessagesToEntries([
  {
    id: "same-run-output-one",
    conversation_id: conversationId,
    run_id: "same-run-multiple-units",
    role: "assistant",
    message_type: "output",
    content: "first unit",
    metadata_json: {},
    timeline_seq: 90,
    timeline_unit_id: "run:same-run-multiple-units:anchor:90",
    canonical_seq: 91,
    created_at: "2026-08-22T00:00:03Z",
    updated_at: "2026-08-22T00:00:03Z",
  },
  {
    id: "same-run-output-two",
    conversation_id: conversationId,
    run_id: "same-run-multiple-units",
    role: "assistant",
    message_type: "output",
    content: "second unit",
    metadata_json: {},
    timeline_seq: 92,
    timeline_unit_id: "run:same-run-multiple-units:anchor:92",
    canonical_seq: 93,
    created_at: "2026-08-22T00:00:04Z",
    updated_at: "2026-08-22T00:00:04Z",
  },
])
assert.deepEqual(
  sameRunMultipleUnits.map((entry) => entry.id),
  [
    "run:same-run-multiple-units:anchor:90",
    "run:same-run-multiple-units:anchor:92",
  ],
  "same-run history must preserve distinct server-owned timeline units"
)

const terminalBodyAfterCumulativeSnapshots = mapConversationMessagesToEntries([
  {
    id: "cumulative-tool-call-one",
    conversation_id: conversationId,
    run_id: "terminal-body-after-cumulative-snapshots",
    role: "assistant",
    message_type: "tool_call",
    content: "",
    metadata_json: {
      scope: "main",
      tool_call_id: "cumulative-call-one",
      tool_name: "read_file",
      full_arguments: "{}",
      canonical_message_seq: 100,
      canonical_message: {
        content: "先检查文件。",
        tool_calls: [
          { id: "cumulative-call-one", name: "read_file", input: {} },
        ],
      },
    },
    timeline_seq: 100,
    timeline_unit_id: "run:terminal-body-after-cumulative-snapshots:anchor:100",
    canonical_seq: 100,
    created_at: "2026-08-22T00:00:05Z",
    updated_at: "2026-08-22T00:00:05Z",
  },
  {
    id: "cumulative-tool-result-one",
    conversation_id: conversationId,
    run_id: "terminal-body-after-cumulative-snapshots",
    role: "tool",
    message_type: "tool_result",
    content: "ok",
    metadata_json: {
      scope: "main",
      tool_call_id: "cumulative-call-one",
      tool_name: "read_file",
      status: "succeeded",
    },
    timeline_seq: 100,
    timeline_unit_id: "run:terminal-body-after-cumulative-snapshots:anchor:100",
    canonical_seq: 101,
    created_at: "2026-08-22T00:00:06Z",
    updated_at: "2026-08-22T00:00:06Z",
  },
  {
    id: "cumulative-tool-call-two",
    conversation_id: conversationId,
    run_id: "terminal-body-after-cumulative-snapshots",
    role: "assistant",
    message_type: "tool_call",
    content: "",
    metadata_json: {
      scope: "main",
      tool_call_id: "cumulative-call-two",
      tool_name: "read_file",
      full_arguments: "{}",
      canonical_message_seq: 102,
      canonical_message: {
        content: "先检查文件。\n继续检查。",
        tool_calls: [
          { id: "cumulative-call-two", name: "read_file", input: {} },
        ],
      },
    },
    timeline_seq: 100,
    timeline_unit_id: "run:terminal-body-after-cumulative-snapshots:anchor:100",
    canonical_seq: 102,
    created_at: "2026-08-22T00:00:07Z",
    updated_at: "2026-08-22T00:00:07Z",
  },
  {
    id: "canonical-terminal-output",
    conversation_id: conversationId,
    run_id: "terminal-body-after-cumulative-snapshots",
    role: "assistant",
    message_type: "output",
    content: "这是必须在 agent loop 结束后继续显示的最终正文。",
    metadata_json: {
      scope: "main::segment:1",
      canonical_message_seq: 103,
      reasoning_content: "准备最终回答。",
    },
    timeline_seq: 100,
    timeline_unit_id: "run:terminal-body-after-cumulative-snapshots:anchor:100",
    canonical_seq: 103,
    created_at: "2026-08-22T00:00:08Z",
    updated_at: "2026-08-22T00:00:08Z",
  },
])
assert.equal(terminalBodyAfterCumulativeSnapshots.length, 1)
assert.equal(terminalBodyAfterCumulativeSnapshots[0].role, "assistant")
assert.ok(
  terminalBodyAfterCumulativeSnapshots[0].pane.blockOrder.some((blockId) => {
    const block = terminalBodyAfterCumulativeSnapshots[0].pane.blocks[blockId]
    return block?.type === "text" && block.content.includes("最终正文")
  }),
  "canonical terminal output must survive earlier cumulative snapshot deltas"
)

let toolWebNodeTree
await act(() => {
  toolWebNodeTree = TestRenderer.create(
    React.createElement(WebNodeList, {
      pane: runningTerminalEntry.pane,
      isStreaming: true,
    })
  )
})
let renderedToolButtons = toolWebNodeTree.root.findAll(
  (node) => node.props["data-tool-call-id"] === "tool-terminal-replay"
)
assert.equal(renderedToolButtons.length, 1)
assert.equal(renderedToolButtons[0].props["data-tool-status"], "running")
await act(() => {
  toolWebNodeTree.update(
    React.createElement(WebNodeList, {
      pane: liveTerminalEntry.pane,
      isStreaming: false,
    })
  )
})
renderedToolButtons = toolWebNodeTree.root.findAll(
  (node) => node.props["data-tool-call-id"] === "tool-terminal-replay"
)
assert.equal(renderedToolButtons.length, 1)
assert.equal(renderedToolButtons[0].props["data-tool-status"], "succeeded")
const liveSummaryNodes = toolWebNodeTree.root.findAll(
  (node) => node.props["data-tool-summary"] === true
)
assert.equal(liveSummaryNodes.length, 1)
assert.equal(
  liveSummaryNodes[0].children.join(""),
  getToolCallSummary(liveTerminalTool),
  "the production Tool WebNode must update its collapsed summary in place"
)
await act(() => renderedToolButtons[0].props.onClick({ defaultPrevented: false }))
const expandedTerminalTree = JSON.stringify(toolWebNodeTree.toJSON())
await act(() => toolWebNodeTree.unmount())

let historyToolWebNodeTree
await act(() => {
  historyToolWebNodeTree = TestRenderer.create(
    React.createElement(WebNodeList, {
      pane: terminalHistoryEntries[0].pane,
      isStreaming: false,
    })
  )
})
const historyToolButton = historyToolWebNodeTree.root.findAll(
  (node) => node.props["data-tool-call-id"] === "tool-terminal-replay"
)
assert.equal(historyToolButton.length, 1)
assert.equal(historyToolButton[0].props["data-tool-status"], "succeeded")
const historySummaryNodes = historyToolWebNodeTree.root.findAll(
  (node) => node.props["data-tool-summary"] === true
)
assert.equal(historySummaryNodes.length, 1)
assert.equal(
  historySummaryNodes[0].children.join(""),
  getToolCallSummary(historyTerminalTool),
  "history refresh must render the same Tool WebNode identity and summary"
)
await act(() => historyToolButton[0].props.onClick({ defaultPrevented: false }))
for (const rendered of [expandedTerminalTree, JSON.stringify(historyToolWebNodeTree.toJSON())]) {
  assert.match(rendered, /"data-terminal-command":true/)
  assert.match(rendered, /"done"/)
  assert.match(rendered, new RegExp(`${i18n.t("chat.agent.exitCode")} 0`))
  assert.doesNotMatch(rendered, /session-history|start_line|end_line/)
}
await act(() => historyToolWebNodeTree.unmount())

const previewCall = event(103, "tool.call.completed", null, {
  tool_call_id: "tool-preview-replay",
  tool_name: "expose_sandbox_port",
  full_arguments: JSON.stringify({ port: 4173 }),
})
const repeatedPreviewPayload = JSON.stringify({
  exposure_id: "exposure-history",
  preview_url: "https://preview.example.test",
  label: "Agent Preview",
  port: 4173,
  status: "active",
}).repeat(2)
const previewResult = event(104, "tool.result", repeatedPreviewPayload, {
  tool_call_id: "tool-preview-replay",
  tool_name: "expose_sandbox_port",
  status: "succeeded",
})
const previewEntry = projectConversationOutputEvent(
  projectConversationOutputEvent(undefined, previewCall, runId),
  previewResult,
  runId
)
let previewWebNodeTree
await act(() => {
  previewWebNodeTree = TestRenderer.create(
    React.createElement(WebNodeList, {
      pane: previewEntry.pane,
      isStreaming: false,
    })
  )
})
assert.match(
  JSON.stringify(previewWebNodeTree.toJSON()),
  /Agent Preview/,
  "concatenated JSON must still select the production sandbox preview renderer"
)
await act(() => previewWebNodeTree.unmount())

const longText = `${"A long streaming paragraph with stable markdown.\n\n".repeat(2600)}Done.`
const events = [
  event(1, "run.started"),
  event(2, "model.reasoning.delta", "Inspecting the request."),
  event(3, "model.text.delta", longText.slice(0, 60_000)),
  event(4, "model.text.delta", longText.slice(60_000)),
  event(5, "tool.call.started", null, { tool_call_id: "tool-a", tool_name: "exec_command" }),
  event(6, "tool.call.started", null, { tool_call_id: "tool-b", tool_name: "web_search" }),
  event(7, "tool.result", "command failed", {
    tool_call_id: "tool-a",
    tool_name: "exec_command",
    status: "failed",
  }),
  event(8, "tool.result", "search succeeded", {
    tool_call_id: "tool-b",
    tool_name: "web_search",
    status: "succeeded",
  }),
  event(9, "model.reasoning.delta", "Delegating a bounded check.", {
    subagent_id: "sub-1",
    subagent_name: "Verifier",
  }, "sub"),
  event(10, "model.text.delta", "Subagent result.", {
    subagent_id: "sub-1",
    subagent_name: "Verifier",
  }, "sub"),
  event(11, "subagent.completed", null, {
    subagent_id: "sub-1",
    subagent_name: "Verifier",
  }, "sub"),
  event(12, "tool.call.started", null, {
    tool_call_id: "approval-1",
    tool_name: "request_user_input",
  }),
  event(13, "tool.result", "Approval required", {
    tool_call_id: "approval-1",
    tool_name: "request_user_input",
    status: "waiting",
  }),
  event(14, "run.awaiting_human"),
  event(15, "run.resumed"),
  event(16, "model.text.delta", "\n\nFinal summary."),
  event(17, "model.text.delta", "Plugin explanation.", {
    web_view: {
      schemaVersion: 1,
      pluginId: "ineffable.web.frontend",
      renderer: "notice",
      nodeId: "notice-terminal",
      status: "settled",
      payload: { title: "Plugin result" },
      fallback: { title: "Plugin result" },
    },
  }),
  event(18, "run.completed"),
]

const encoder = new TextEncoder()
const wire = events
  .map((item) => `data: ${JSON.stringify({ type: "event", event: item })}\n\n`)
  .join("")
const byteChunks = []
for (let offset = 0; offset < wire.length; offset += 137) {
  byteChunks.push(encoder.encode(wire.slice(offset, offset + 137)))
}
const response = new Response(
  new ReadableStream({
    start(controller) {
      for (const chunk of byteChunks) controller.enqueue(chunk)
      controller.close()
    },
  })
)
const parsed = []
await parseSseStream(response, normalizeGatewayEnvelope, (envelope) => {
  if (envelope.type === "event") parsed.push(envelope.event)
})
assert.deepEqual(parsed, events, "arbitrarily chunked SSE must preserve canonical events")

function project(inputEvents) {
  let entry
  let runtime = createConversationRunRuntime(conversationId)
  for (const item of inputEvents) {
    runtime = reduceConversationRunRuntime(runtime, { type: "event", event: item })
    if (
      item.event.startsWith("model.") ||
      item.event.startsWith("tool.") ||
      item.event.startsWith("subagent.")
    ) {
      entry = projectConversationOutputEvent(entry, item, runId)
    }
  }
  assert.ok(entry)
  return {
    runtime,
    entry: {
      ...entry,
      pane: finalizePane(entry.pane),
    },
  }
}

const live = project(parsed)
const replay = project(events)
function semanticPane(pane) {
  return {
    blocks: getPaneBlocks(pane).map((block) => {
      if (block.type === "tool") return { type: block.type, toolId: block.toolId }
      if (block.type === "plugin") return { type: block.type, node: block.node }
      return { type: block.type, content: block.content, ...(block.type === "think" ? { open: block.open } : {}) }
    }),
    tools: pane.tools,
  }
}
assert.equal(live.runtime.lifecycle, "completed")
assert.equal(live.runtime.terminalEventSeen, true)
assert.equal(live.runtime.lastSeq, 18)
assert.deepEqual(semanticPane(live.entry.pane), semanticPane(replay.entry.pane))
assert.equal(live.entry.subagentOrder.length, 1)
assert.equal(live.entry.subagents["sub-1"].status, "done")
assert.equal(live.entry.pane.tools["tool-a"].status, "failed")
assert.equal(live.entry.pane.tools["tool-b"].status, "succeeded")
assert.equal(live.entry.pane.tools["approval-1"].status, "waiting")
assert.ok(
  getPaneBlocks(live.entry.pane).some(
    (block) => block.type === "text" && block.content.includes("Final summary.")
  )
)
assert.ok(
  getPaneBlocks(live.entry.pane).some(
    (block) => block.type === "text" && block.content.includes("Plugin explanation.")
  ),
  "declarative view must not swallow content from the same event"
)
assert.ok(
  getPaneBlocks(live.entry.pane).some(
    (block) => block.type === "plugin" && block.node.nodeId === "notice-terminal"
  )
)

const historyEntries = mapConversationMessagesToEntries([
  {
    id: "message-plugin",
    conversation_id: conversationId,
    run_id: runId,
    role: "assistant",
    message_type: "output",
    content: "Plugin explanation.",
    content_json: null,
    metadata_json: events[16].metadata,
    created_at: "2026-08-22T00:00:00Z",
    updated_at: "2026-08-22T00:00:00Z",
  },
])
assert.equal(historyEntries.length, 1)
const historyAssistant = historyEntries[0]
assert.equal(historyAssistant.role, "assistant")
assert.ok(
  historyAssistant.role === "assistant" &&
    getPaneBlocks(historyAssistant.pane).some(
      (block) => block.type === "plugin" && block.node.nodeId === "notice-terminal"
    ),
  "canonical history must rebuild the declared Plugin node"
)
const isolatedLivePlugin = projectConversationOutputEvent(
  undefined,
  events[16],
  runId
)
assert.ok(historyAssistant.role === "assistant")
assert.deepEqual(
  semanticPane(finalizePane(isolatedLivePlugin.pane)),
  semanticPane(historyAssistant.pane),
  "live Plugin projection and canonical terminal history must reconcile"
)

const cumulativePluginNode = events[16].metadata.web_view
let cumulativeLive = projectConversationOutputEvent(
  undefined,
  event(30, "model.text.delta", "A", { web_view: cumulativePluginNode }),
  runId
)
cumulativeLive = projectConversationOutputEvent(
  cumulativeLive,
  event(31, "model.text.delta", "B"),
  runId
)
const cumulativeHistory = mapConversationMessagesToEntries([
  {
    id: "plugin-snapshot",
    conversation_id: conversationId,
    run_id: runId,
    role: "assistant",
    message_type: "output",
    content: "A",
    metadata_json: { web_view: cumulativePluginNode },
    created_at: "2026-08-22T00:00:00Z",
    updated_at: "2026-08-22T00:00:00Z",
  },
  {
    id: "terminal-snapshot",
    conversation_id: conversationId,
    run_id: runId,
    role: "assistant",
    message_type: "output",
    content: "B",
    metadata_json: {},
    created_at: "2026-08-22T00:00:01Z",
    updated_at: "2026-08-22T00:00:01Z",
  },
])
assert.equal(cumulativeHistory.length, 1)
assert.ok(cumulativeHistory[0].role === "assistant")
assert.deepEqual(
  semanticPane(finalizePane(cumulativeLive.pane)),
  semanticPane(cumulativeHistory[0].pane),
  "independent terminal segment must follow the Plugin segment"
)

const partialMarkdownTable = [
  "| # | Node | Stage |",
  "| --- | --- | --- |",
  "| 1 | input_recorder | before_model |",
].join("\n")
const refreshedEntries = mapConversationMessagesToEntries([
  {
    id: "partial-markdown-snapshot",
    conversation_id: conversationId,
    run_id: runId,
    role: "assistant",
    message_type: "output",
    content: partialMarkdownTable,
    metadata_json: {},
    created_at: "2026-08-22T00:00:00Z",
    updated_at: "2026-08-22T00:00:00Z",
  },
])
const refreshedAssistantId = findAssistantEntryIdForRun(refreshedEntries, runId)
assert.equal(refreshedAssistantId, "partial-markdown-snapshot")
const refreshedAssistant = refreshedEntries.find(
  (entry) => entry.role === "assistant" && entry.id === refreshedAssistantId
)
assert.ok(refreshedAssistant?.role === "assistant")
const continuedAssistant = projectConversationOutputEvent(
  refreshedAssistant,
  event(32, "model.text.delta", "\n| 2 | compact | before_model |"),
  runId
)
const continuedTextBlock = getPaneBlocks(continuedAssistant.pane).find(
  (block) => block.type === "text"
)
assert.equal(
  continuedTextBlock?.content,
  `${partialMarkdownTable}\n| 2 | compact | before_model |`,
  "refresh resume must append SSE Markdown to the persisted entry for the same run"
)
let refreshedMarkdownTree
await act(() => {
  refreshedMarkdownTree = TestRenderer.create(
    React.createElement(WebNodeList, {
      pane: continuedAssistant.pane,
      isStreaming: true,
    })
  )
})
const refreshedMarkdownJson = JSON.stringify(refreshedMarkdownTree.toJSON())
assert.match(refreshedMarkdownJson, /<table>/)
assert.match(refreshedMarkdownJson, /compact/)
await act(() => refreshedMarkdownTree.unmount())

const lazyImagePane = {
  blockOrder: ["lazy-image"],
  blocks: {
    "lazy-image": {
      id: "lazy-image",
      type: "text",
      content: "![preview](https://example.com/preview.png)",
    },
  },
  tools: {},
  activeThinkBlockId: null,
  activeTextBlockId: null,
  pendingTagBuffer: "",
  receivedTextDelta: false,
}
let lazyImageTree
await act(() => {
  lazyImageTree = TestRenderer.create(
    React.createElement(WebNodeList, { pane: lazyImagePane })
  )
})
const lazyImageJson = JSON.stringify(lazyImageTree.toJSON())
assert.match(lazyImageJson, /loading=\\"lazy\\"/)
assert.match(lazyImageJson, /decoding=\\"async\\"/)
await act(() => lazyImageTree.unmount())

const oversizedTailMarker = "OVERSIZED_MARKDOWN_TAIL_MUST_STAY_DEFERRED"
const oversizedMarkdownPane = {
  ...lazyImagePane,
  blockOrder: ["oversized-markdown"],
  blocks: {
    "oversized-markdown": {
      id: "oversized-markdown",
      type: "text",
      content: `${"# bounded preview\n".repeat(20_000)}${oversizedTailMarker}`,
    },
  },
}
let oversizedMarkdownTree
await act(() => {
  oversizedMarkdownTree = TestRenderer.create(
    React.createElement(WebNodeList, { pane: oversizedMarkdownPane })
  )
})
assert.equal(
  oversizedMarkdownTree.root.findAll(
    (node) => node.props["data-oversized-markdown"] !== undefined
  ).length,
  1,
  "a single oversized visible Web Node must use the bounded preview"
)
assert.doesNotMatch(
  JSON.stringify(oversizedMarkdownTree.toJSON()),
  new RegExp(oversizedTailMarker),
  "the collapsed oversized node must not parse or materialize its full tail"
)
await act(() => oversizedMarkdownTree.unmount())
let oversizedStreamingTree
await act(() => {
  oversizedStreamingTree = TestRenderer.create(
    React.createElement(WebNodeList, {
      pane: oversizedMarkdownPane,
      isStreaming: true,
    })
  )
})
assert.match(
  JSON.stringify(oversizedStreamingTree.toJSON()),
  new RegExp(oversizedTailMarker),
  "an oversized streaming node must retain a bounded live tail"
)
await act(() => oversizedStreamingTree.unmount())

const partialReasoningTable = [
  "| # | Check | Result |",
  "| --- | --- | --- |",
  "| 1 | schema | valid |",
].join("\n")
const refreshedReasoningEntries = mapConversationMessagesToEntries([
  {
    id: "partial-reasoning-snapshot",
    conversation_id: conversationId,
    run_id: runId,
    role: "assistant",
    message_type: "output",
    content: "",
    content_json: { reasoning_content: partialReasoningTable },
    metadata_json: {},
    created_at: "2026-08-22T00:00:00Z",
    updated_at: "2026-08-22T00:00:00Z",
  },
])
const refreshedReasoning = refreshedReasoningEntries[0]
assert.ok(refreshedReasoning?.role === "assistant")
const continuedReasoning = projectConversationOutputEvent(
  refreshedReasoning,
  event(
    33,
    "model.text.delta",
    "\n| 2 | resume | valid |</think>\n\nFinal answer."
  ),
  runId
)
const continuedReasoningBlocks = getPaneBlocks(continuedReasoning.pane)
const continuedThinkBlock = continuedReasoningBlocks.find(
  (block) => block.type === "think"
)
assert.equal(
  continuedThinkBlock?.content,
  `${partialReasoningTable}\n| 2 | resume | valid |`,
  "refresh resume must append a mid-think SSE suffix to the persisted reasoning block"
)
assert.equal(
  continuedReasoningBlocks.filter((block) => block.type === "think").length,
  1,
  "refresh resume must not split one Markdown reasoning document into two think blocks"
)
let refreshedReasoningTree
await act(() => {
  refreshedReasoningTree = TestRenderer.create(
    React.createElement(WebNodeList, {
      pane: continuedReasoning.pane,
      isStreaming: true,
    })
  )
})
const reasoningTrigger = refreshedReasoningTree.root.findAllByType("button")[0]
await act(() => reasoningTrigger.props.onClick({ defaultPrevented: false }))
const refreshedReasoningJson = JSON.stringify(refreshedReasoningTree.toJSON())
assert.match(refreshedReasoningJson, /<table>/)
assert.match(refreshedReasoningJson, /resume/)
assert.match(refreshedReasoningJson, /Final answer/)
await act(() => refreshedReasoningTree.unmount())

const thousandNodeBlocks = Array.from({ length: 1000 }, (_, index) => {
  const id = `perf-${index}`
  if (index % 4 === 1) {
    return [id, { id, type: "think", content: `reasoning ${index}`, open: false }]
  }
  if (index % 4 === 2) {
    return [id, { id, type: "tool", toolId: id }]
  }
  if (index % 4 === 3) {
    return [id, { id, type: "update", content: `update ${index}` }]
  }
  return [
    id,
    {
      id,
      type: "text",
      content:
        index === 996
          ? `\`\`\`typescript\n${"const value = 1;\n".repeat(2000)}\`\`\``
          : `row ${index}`,
    },
  ]
})
const thousandNodeTools = Object.fromEntries(
  Array.from({ length: 1000 }, (_, index) => index)
    .filter((index) => index % 4 === 2)
    .map((index) => {
      const id = `perf-${index}`
      const publishesArtifact = index % 100 === 2
      return [
        id,
        {
          id,
          name: publishesArtifact ? "publish_sandbox_file" : "exec_command",
          input: publishesArtifact ? "" : JSON.stringify({ command: `echo ${index}` }),
          output: publishesArtifact
            ? JSON.stringify({
                workspace_id: "workspace-perf",
                object_id: `object-${index}`,
                version_id: `version-${index}`,
                path: `reports/${index}.md`,
                mime_type: "text/markdown",
                size_bytes: index,
              })
            : `result ${index}`,
          status: "succeeded",
        },
      ]
    })
)
const perfSubagentOrder = Array.from({ length: 100 }, (_, index) => `perf-sub-${index}`)
const perfSubagents = Object.fromEntries(
  perfSubagentOrder.map((id, index) => [
    id,
    {
      id,
      name: `Subagent ${index}`,
      status: "completed",
      blockOrder: [`${id}-text`],
      blocks: {
        [`${id}-text`]: { id: `${id}-text`, type: "text", content: `done ${index}` },
      },
      tools: {},
      activeThinkBlockId: null,
      activeThinkMode: null,
      pendingTagBuffer: "",
      receivedTextDelta: false,
    },
  ])
)
const thousandNodePane = {
  blockOrder: Array.from({ length: 1000 }, (_, index) => `perf-${index}`),
  blocks: Object.fromEntries(thousandNodeBlocks),
  tools: thousandNodeTools,
  activeThinkBlockId: null,
  activeThinkMode: null,
  activeTextBlockId: null,
  pendingTagBuffer: "",
  receivedTextDelta: false,
}
let virtualizedThousandNodeTree
await act(() => {
  virtualizedThousandNodeTree = TestRenderer.create(
    React.createElement(WebNodeList, {
      pane: thousandNodePane,
      subagentOrder: perfSubagentOrder,
      subagents: perfSubagents,
    })
  )
})
const materializedNodeRows = virtualizedThousandNodeTree.root.findAll(
  (node) => node.props["data-web-node-row"] !== undefined
)
assert.ok(
  materializedNodeRows.length <= 80,
  `1000 canonical Web Nodes must materialize a bounded normal-flow window, got ${materializedNodeRows.length}`
)
await act(() => virtualizedThousandNodeTree.unmount())

const subagentToolHistory = mapConversationMessagesToEntries([
  {
    id: "subagent-tool-plugin",
    conversation_id: conversationId,
    run_id: runId,
    role: "tool",
    message_type: "tool_result",
    content: "done",
    metadata_json: {
      scope: "sub",
      subagent_id: "sub-tool",
      subagent_name: "Tool verifier",
      tool_call_id: "sub-tool-call",
      tool_name: "web_search",
      status: "succeeded",
      web_view: {
        ...cumulativePluginNode,
        nodeId: "subagent-tool-view",
      },
    },
    created_at: "2026-08-22T00:00:00Z",
    updated_at: "2026-08-22T00:00:00Z",
  },
])
assert.equal(subagentToolHistory.length, 1)
assert.ok(subagentToolHistory[0].role === "assistant")
assert.ok(
  subagentToolHistory[0].role === "assistant" &&
    getPaneBlocks(subagentToolHistory[0].subagents["sub-tool"]).some(
      (block) =>
        block.type === "plugin" && block.node.nodeId === "subagent-tool-view"
    ),
  "subagent tool history must preserve the declared Plugin node"
)

let disconnected = createConversationRunRuntime(conversationId)
for (const item of events.slice(0, 8)) {
  disconnected = reduceConversationRunRuntime(disconnected, { type: "event", event: item })
}
disconnected = reduceConversationRunRuntime(disconnected, { type: "transport_closed" })
assert.equal(disconnected.lifecycle, "running")
assert.equal(disconnected.terminalEventSeen, false)
for (const item of events.slice(5)) {
  disconnected = reduceConversationRunRuntime(disconnected, { type: "event", event: item })
}
assert.equal(disconnected.lifecycle, "completed")
assert.equal(disconnected.lastSeq, 18)

let cancelled = createConversationRunRuntime("conversation-cancelled")
const startedAt = "2026-11-29T01:02:03Z"
cancelled = reduceConversationRunRuntime(cancelled, {
  type: "event",
  event: {
    ...event(1, "run.started"),
    run_id: "run-cancelled",
    metadata: {
      schema_version: 1,
      conversation_id: "conversation-cancelled",
      conversation_run_id: "run-cancelled",
      started_at: startedAt,
    },
  },
})
assert.equal(cancelled.currentRun.started_at, startedAt)
const withoutClock = { ...cancelled.currentRun }
delete withoutClock.started_at
cancelled = reduceConversationRunRuntime(cancelled, { type: "run-snapshot", run: withoutClock })
assert.equal(cancelled.currentRun.started_at, startedAt, "a same-run snapshot without timing keeps the confirmed start")
cancelled = reduceConversationRunRuntime(cancelled, {
  type: "event",
  event: {
    ...event(2, "run.cancelled"),
    run_id: "run-cancelled",
    metadata: {
      schema_version: 1,
      conversation_id: "conversation-cancelled",
      conversation_run_id: "run-cancelled",
    },
  },
})
assert.equal(cancelled.lifecycle, "cancelled")
assert.equal(cancelled.terminalEventSeen, true)

const exceptionRegistry = new WebNodeRendererRegistry().register(
  "ineffable.web.fixture",
  "exception",
  ({ node }) => {
    if (node.payload.fail) throw new Error("fixture renderer failed")
    return React.createElement("span", null, node.payload.label)
  }
)
const fallbackRenderer = ({ node }) =>
  React.createElement("span", null, `fallback:${node.fallback.title}`)
const exceptionNode = {
  schemaVersion: WEB_NODE_SCHEMA_VERSION,
  pluginId: "ineffable.web.fixture",
  renderer: "exception",
  nodeId: "exception-node",
  status: "settled",
  payload: { fail: true, label: "broken" },
  fallback: { title: "Safe view" },
}
const originalConsoleError = console.error
console.error = () => {}
let exceptionTree
try {
  await act(() => {
    exceptionTree = TestRenderer.create(
      React.createElement(WebNodeSeat, {
        node: exceptionNode,
        registry: exceptionRegistry,
        context: { prefersReducedMotion: false },
        fallbackRenderer,
      })
    )
  })
  assert.match(JSON.stringify(exceptionTree.toJSON()), /fallback:Safe view/)
  await act(() => {
    exceptionTree.update(
      React.createElement(WebNodeSeat, {
        node: { ...exceptionNode, payload: { fail: false, label: "recovered" } },
        registry: exceptionRegistry,
        context: { prefersReducedMotion: false },
        fallbackRenderer,
      })
    )
  })
  assert.match(JSON.stringify(exceptionTree.toJSON()), /recovered/)
} finally {
  console.error = originalConsoleError
  if (exceptionTree) await act(() => exceptionTree.unmount())
}

console.log("chat web integration checks passed")

// A guided acceptance must create a new answer even if an older assistant is last in a cached array.
{
  const runId = "guided-boundary-run"
  const old = { ...createAssistantEntry("done", runId), id: "assistant-before" }
  const progress = { message_id: "guide", message_seq: 2, conversation_id: "c", kind: "guided", phase: "accepted", run_id: runId, run_state: "streaming", execution_epoch: 1, run_version: 1 }
  const accepted = reduceConversationTimeline([old], { type: "input-progress", progress, content: "adjust" })
  assert.equal(findAssistantEntryIdForRun([accepted.find(entry => entry.id === "message:guide"), old], runId), null, "same run id cannot select the previous answer")
  const next = bindAssistantToHumanBoundary(createAssistantEntry("streaming", runId), accepted)
  assert.equal(next.timelineUnitId, `run:${runId}:anchor:3`)
  assert.equal(findAssistantEntryIdForRun([...accepted, next], runId), next.id)
  const beforeOnly = { ...old, id: "canonical-before", timelineUnitId: `run:${runId}:anchor:2`, timelineSeq: 2, canonicalMessageSeqEnd: 10 }
  const merged = reduceConversationTimeline([...accepted, next], { type: "canonical-patch", entries: [beforeOnly] })
  assert.ok(merged.some((entry) => entry.id === next.id), "earlier answer committed late cannot replace guided live output")
  const once = bindOptimisticUserMessage([...accepted, {id:"optimistic",role:"user",content:"adjust"}], "optimistic", "guide")
  assert.equal(once.filter((entry) => entry.role === "user").length, 1, "acceptance before HTTP receipt must not duplicate the input")
}

{
  const progress = { message_id: "B", message_seq: 2, conversation_id: "A", kind: "guided", phase: "accepted", run_id: "r", run_state: "streaming", execution_epoch: 1, run_version: 1 }
  const b = { id: "message:B", role: "user", content: "B", timelineSeq: 2, inputProgress: progress }
  const c = { id: "message:C", role: "user", content: "C", timelineSeq: 3, inputProgress: { ...progress, message_id: "C", phase: "received" } }
  const answer = bindAssistantToHumanBoundary(createAssistantEntry("streaming", "r"), [b,c])
  const live = reduceConversationTimeline([b,c], { type: "assistant-entry", entry: answer })
  assert.deepEqual(live.map((entry) => entry.id), [b.id, answer.id, c.id])
  assert.deepEqual(reduceConversationTimeline([], { type: "hydrate", entries: [b,c,answer] }).map((entry) => entry.id), [b.id, answer.id, c.id], "hydrate must use the same equal-sequence order")
  const cache = new ConversationWindowCache()
  const snapshot = { entries: [{ id: "guided-optimistic", role: "user", content: "B" }], renderedEntryLimit: 20, olderMessagesCursor: null, hasOlderMessages: false, scrollAnchor: { atBottom: true, scrollTop: 0 } }
  cache.set("A", snapshot)
  cache.set("other", { ...snapshot, entries: [c] })
  cache.removeEntry("A", "guided-optimistic")
  assert.deepEqual(cache.get("other").entries, [c], "late cleanup cannot change selected other conversation")
  assert.deepEqual(reduceConversationTimeline(cache.get("A").entries, {type:"canonical-patch",entries:[b]}).map((entry)=>entry.id), [b.id])
}

// Web results use the same renderer for live and persisted output, selected by schema.
for (const [name, input, activity, target] of [
  ["web", '{"command":"search","query":"Version guide","max_results":', "webSearch", "Version guide"],
  ["web__93a78d52796e915c", '{"command":"fetch","url":"https://example.com/","offset":', "webFetch", "https://example.com/"],
  ["skills", '{"command":"read","skill_id":"release-notes","provider_id":', "skill", "release-notes"],
]) {
  const draft = { id: name, name, input, output: "", status: "preparing" }
  assert.equal(getToolProcessActivity(draft), activity)
  assert.equal(getToolCallPresentation(draft).action?.target, target)
}
assert.equal(safeWebSourceUrl("javascript:alert(1)"), null)
assert.equal(safeWebSourceUrl("https://user:secret@example.com/"), null)
assert.equal(parseWebToolResult('{"kind":"web_search","schema_version":2}'), null)
const webOutput = JSON.stringify({ kind: "web_search", schema_version: 1, content_origin: "untrusted_external", partial: true, results: [
  { title: "Official source", url: "https://example.com/", snippet: "<script>not executable</script>" },
  { title: "Unsafe", url: "javascript:alert(1)", snippet: "hidden" },
] })
const webResult = parseWebToolResult(webOutput)
assert.equal(webResult.results.length, 1)
assert.equal(webResult.partial, true)
let webTree
const webCard = tool => React.createElement(ToolCallCard, { tool, canRespondToUserInput: false })
await act(async () => {
  webTree = TestRenderer.create(webCard({
    id: "web-result", name: "provider_alias", input: "{}", output: webOutput, status: "succeeded",
  }))
})
assert.match(JSON.stringify(webTree.toJSON()), /部分结果|Partial results/)
assert.equal(webTree.root.findAllByType("a").length, 0, "collapsed web results defer source content")
const shell = webTree.root.findByType(ToolCallShell)
await act(async () => { shell.findByType("button").props.onClick({ defaultPrevented: false }) })
const sourceLinks = webTree.root.findAllByType("a")
assert.equal(sourceLinks.length, 1)
assert.equal(sourceLinks[0].props.href, "https://example.com/")
assert.equal(sourceLinks[0].props.rel, "noopener noreferrer")
assert.equal(webTree.root.findAllByType("script").length, 0)
await act(async () => { webTree.unmount() })
assert.equal(getToolCallPresentation({ id: "unknown", name: "web_search", input: "", output: "unknown payload", status: "succeeded" }).webResult, null)
console.log("web search and page result rendering checks passed")

for (const [code, pattern] of [["rate_limited", /限流|rate limited/], ["captcha", /验证码|CAPTCHA/]]) {
  const output = JSON.stringify({kind:"web_search",schema_version:1,error:"generic upstream",code,retry_after_seconds:30,warnings:[{source:"google cse",code}]})
  assert.equal(parseWebToolResult(output).retryAfter, 30)
  let tree
  await act(async () => { tree = TestRenderer.create(webCard({ id: code, name: "alias", input: "{}", output, status: "failed" })) })
  assert.match(JSON.stringify(tree.toJSON()), pattern)
  await act(async () => { tree.root.findByType(ToolCallShell).findByType("button").props.onClick({defaultPrevented:false}) })
  assert.match(JSON.stringify(tree.toJSON()), /30/)
  assert.match(JSON.stringify(tree.toJSON()), /google cse/)
  await act(async () => { tree.unmount() })
}
assert.equal(parseWebToolResult(JSON.stringify({kind:"web_search",schema_version:1,error:"x",retry_after_seconds:-1})).retryAfter,null)
assert.equal(parseWebToolResult(JSON.stringify({kind:"web_search",schema_version:1,error:"x",retry_after_seconds:999999})).retryAfter,null)
console.log("web search failure and cooldown rendering checks passed")

{
  let tree
  const output = JSON.stringify({kind:"web_fetch",schema_version:1,error:"Web request deadline exceeded",code:"timeout"})
  await act(async () => { tree = TestRenderer.create(webCard({ id: "fetch-timeout", name: "alias", input: "{}", output, status: "failed" })) })
  const rendered = JSON.stringify(tree.toJSON())
  assert.match(rendered, /网络请求响应超时|web request timed out/)
  assert.doesNotMatch(rendered, /搜索来源|search source/)
  await act(async () => { tree.unmount() })
}

assert.equal(pendingQueueReasonKey("streaming", "context_request_overflow"), "chat.composer.queueWaiting")
assert.equal(pendingQueueReasonKey("awaiting_human"), "chat.composer.queueAwaitingHuman")
assert.equal(pendingQueueReasonKey("failed", "context_storage_overflow"), "chat.composer.queueStorageOverflow")
assert.equal(pendingQueueReasonKey("failed", "context_protected_overflow"), "chat.composer.queueInputOverflow")
assert.equal(pendingQueueReasonKey("failed", "context_request_overflow"), "chat.composer.queueRequestOverflow")
assert.equal(pendingQueueReasonKey("cancelled"), "chat.composer.queueStopped")
assert.equal(pendingQueueReasonKey("completed"), "chat.composer.queueStopped")
assert.equal(pendingQueueReasonKey("failed", "untrusted provider content"), "chat.composer.queueBlocked")
