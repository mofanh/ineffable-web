import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

function source(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
}

const apiClient = source("src/lib/api/api-client.ts")
const sseParser = source("src/lib/api/chat/sse-stream.ts")
const gatewayEvents = source("src/lib/api/chat/gateway-events.ts")
const sidebar = source("src/features/chat/gateway-chat-sidebar.tsx")
const paneState = source("src/features/chat/chat-pane-state.ts")
const projector = source(
  "src/features/chat/runtime/conversation-event-projector.ts"
)
const messageList = source("src/features/chat/components/chat-message-list.tsx")
const chatComposer = source("src/features/chat/components/chat-composer.tsx")
const inputGroup = source("src/components/ui/input-group.tsx")
const composerSingleSelect = source(
  "src/features/chat/components/composer-single-select.tsx"
)
const chatHeader = source("src/app/dsh/conversation-header.jsx")
const agentNodePage = source("src/pages/agent-node-management-page.tsx")
const agentNodeView = source(
  "src/features/chat/components/agent-evolution-panel.tsx"
)
const agentEvolutionInvalidation = source(
  "src/features/chat/model/agent-evolution-invalidation.ts"
)
const appSidebar = source("src/app/dsh/sidebar.jsx")
const router = source("src/routes/router.tsx")
const agentPane = source("src/features/chat/components/agent-pane.tsx")
const toolCallShell = source(
  "src/features/chat/components/tool-call-shell.tsx"
)
const webNodeRegistry = source(
  "src/features/chat/components/web-node-registry.tsx"
)
const history = source("src/features/chat/model/chat-history.ts")
const composerRuntimeSelection = source(
  "src/features/chat/model/composer-runtime-selection.ts"
)
const canonicalMessageEvent = source(
  "src/features/chat/model/canonical-message-event.ts"
)
const toolPresentation = source(
  "src/features/chat/model/tool-call-presentation.ts"
)
const workspaceArtifacts = source(
  "src/features/chat/runtime/workspace-artifacts.ts"
)

assert.doesNotMatch(apiClient, /getReader\(\)/)
assert.match(sseParser, /getReader\(\)/)
assert.doesNotMatch(gatewayEvents, /tool=|call_id=|parseToolEnvelopeContent/)
assert.doesNotMatch(paneState, /output\.includes|output\.startsWith/)
assert.doesNotMatch(
  sidebar,
  /"run_completed"|"run_cancelled"|"run_awaiting_human"|"tool_call_done"|"text_delta"/
)
assert.match(sidebar, /new ConversationRuntimeController/)
assert.match(sidebar, /runtimeStoreRef\.current\.applyEvent/)
assert.match(sidebar, /projectConversationOutputEvent/)
assert.match(sidebar, /messageProjectionRequestRef/)
assert.match(sidebar, /shouldApplyConversationProjection/)
assert.match(
  sidebar,
  /selectConversationTarget\(targetConversationId\s*,\s*true\)/
)
assert.match(projector, /"assistant\.snapshot"/)
assert.match(projector, /"subagent\.completed"/)
assert.doesNotMatch(messageList, /\bAgentPane\b/)
assert.doesNotMatch(agentPane, /export const AgentPane/)
assert.match(agentPane, /<WebNodeSeat/)
assert.match(agentPane, /getToolCallPresentation\(tool\)/)
assert.match(toolCallShell, /data-tool-call-id=\{tool\.id\}/)
assert.doesNotMatch(toolPresentation, /tool\.output\.(includes|startsWith)/)
assert.match(agentPane, /parseLeadingJsonObject\(tool\.output\)/)
assert.match(workspaceArtifacts, /tool\.workspaceChanges/)
assert.doesNotMatch(workspaceArtifacts, /includes\(tool\.name\)/)
assert.match(webNodeRegistry, /registry\.render\(node, context, fallbackRenderer\)/)
assert.doesNotMatch(messageList, /SubagentNodeGroup|subagentOrder\.map/)
assert.match(agentPane, /registerDefaultWebNodeRenderer\([\s\S]*"subagent"/)
assert.match(history, /projectDeclaredWebNode/)
assert.match(history, /canonicalMessagesToGatewayEvents/)
assert.match(history, /modelProfileId/)
assert.match(history, /sandboxEnvironmentId/)
assert.match(history, /runDurationMs/)
assert.match(history, /findLatestConversationRuntimeSelection/)
assert.match(history, /metadata\?\.model_profile_id/)
assert.match(history, /sandbox\.environment_id/)
assert.match(messageList, /data-assistant-answer-footer/)
assert.match(messageList, /data-answer-run-metadata/)
assert.match(sidebar, /modelDisplayNames=\{modelDisplayNames\}/)
assert.match(sidebar, /sandboxDisplayNames=\{sandboxDisplayNames\}/)
assert.match(messageList, /entry\.sandboxEnvironmentId/)
assert.match(sidebar, /findLatestConversationRuntimeSelection\(response\.messages, response\.latest_input_runtime_preference\)/)
assert.match(sidebar, /reconcileCanonicalComposerRuntimeSelection/)
assert.match(sidebar, /commitAcceptedComposerRuntimeSelection/)
assert.match(router, /["']\/agent-nodes["']/)
assert.doesNotMatch(appSidebar, /sidebar\.navigation\.agentNodes/)
assert.match(source("src/app/shell/settings-overlay.tsx"), /\/agent-nodes/)
assert.match(source("src/pages/settings-page.tsx"), /return null/)
assert.match(agentNodePage, /getAgentEvolutionProjection/)
assert.match(agentNodePage, /searchParams\.get\("workspace"\) \|\| undefined/)
assert.doesNotMatch(agentNodePage, /readCachedComposerRuntimeSelection|useWorkspaceSession/)
assert.match(sidebar, /submissionRuntimeOverrides = \{\s*workspace: \{ mode: "disabled" as const \},\s*reasoning_effort: submissionRuntimeSelection\.reasoningEffort,\s*\}/)
assert.doesNotMatch(sidebar, /workspaceControls|setWorkspaceDraft/)
assert.match(agentNodePage, /<AgentNodeManagementView/)
assert.match(agentNodePage, /matchesAgentNodeProjectionTarget/)
assert.match(agentNodePage, /projectionTargetKey === targetKey/)
assert.match(agentNodePage, /disabled=\{conversations\.length === 0 \|\| isMutationBusy\}/)
assert.match(agentNodePage, /subscribeAgentEvolutionChanged/)
assert.match(agentNodeView, /updateAgentDefinitionTrial/)
assert.match(agentNodeView, /updateAgentDefinitionDefault/)
assert.match(agentNodeView, /runRuntimeLabCommand/)
assert.match(agentNodeView, /publishAgentEvolutionChanged/)
assert.match(sidebar, /subscribeAgentEvolutionChanged/)
assert.match(sidebar, /publishAgentEvolutionChanged/)
assert.match(sidebar, /agentEvolutionRequestRef/)
assert.match(sidebar, /requestId !== agentEvolutionRequestRef\.current/)
assert.match(agentEvolutionInvalidation, /CustomEvent<AgentEvolutionChangedDetail>/)
assert.doesNotMatch(chatHeader, /Runtime Lab|onOpenAgentEvolution/)
assert.match(
  sidebar,
  /cacheKey: \["chat-sandbox-environments", currentSessionId, accessToken\]/,
  "sandbox directory snapshots must belong to the current authenticated session"
)
assert.match(
  sidebar,
  /cacheKey: \["chat-model-profiles", currentSessionId, accessToken\]/,
  "model directory snapshots must use the same session-scoped resource owner"
)
assert.doesNotMatch(sidebar, /sandboxOptionsLoadedRef|modelProfilesLoadedRef|sandboxOptionsRequestRef/,
  "catalogs must not recreate a second state machine alongside useApiResource")
assert.match(composerRuntimeSelection, /runtime-selection-draft/)
assert.match(composerRuntimeSelection, /RUNTIME_SELECTION_DRAFT_VERSION/)
assert.doesNotMatch(
  chatComposer,
  /!nextValue &&[\s\S]{0,300}!sandboxOptions\.some/,
  "the obsolete native Select hydration guard must not block an explicit no-sandbox choice"
)
assert.match(
  composerSingleSelect,
  /function choose\(option: ComposerSingleSelectOption\) \{\s*if \(disabled \|\| option\.disabled\) return\s*const changeValue = secondary\?\.onValueChange \?\? onValueChange\s*changeValue\(option\.value\)/,
  "the Composer picker must reject disabled choices at its single selection boundary"
)
assert.equal([...composerSingleSelect.matchAll(/\bchangeValue\(/g)].length, 1)
assert.match(composerSingleSelect, /onClick=\{\(\) => choose\(option\)\}/)
assert.match(composerSingleSelect, /event\.key === "Enter"[\s\S]{0,220}choose\(activeOption\)/)
assert.equal([...composerSingleSelect.matchAll(/\bchoose\(/g)].length, 3,
  "only an option click or an explicit keyboard confirmation may publish a choice")
assert.match(composerSingleSelect, /role="listbox"/)
assert.match(composerSingleSelect, /overflow-y-auto overscroll-contain/)
assert.match(composerSingleSelect, /tabIndex=\{option\.value === activeValue/)
assert.match(
  inputGroup,
  /!e\.currentTarget\.contains\(target\)/,
  "InputGroup addon clicks bubbling through a React portal must not steal focus from popup controls"
)
assert.match(
  inputGroup,
  /querySelector<HTMLElement>\("\[data-slot='input-group-control'\]"\)/,
  "InputGroup addon whitespace must focus its declared control instead of a hidden descendant input"
)
const modelProfileSelect = source("src/features/chat/components/model-profile-select.tsx")
assert.doesNotMatch(
  chatComposer + modelProfileSelect,
  /__auto__|__default__|chat\.composer\.defaultModel/,
  "an empty model selection must not be represented as a synthetic Auto option"
)
assert.match(
  chatComposer,
  /value=\{selectedModelProfileId\}/,
  "an empty model selection must remain an actual empty controlled value"
)
assert.match(
  modelProfileSelect,
  /chat\.composer\.noModelSelected/,
  "an available catalog with no selection must render an explicit unselected placeholder"
)
assert.match(chatComposer, /isModelCatalogLoaded/)
assert.match(sidebar, /reconcileCanonicalComposerRuntimeSelection/)
assert.match(sidebar, /resolveConfirmedComposerModelProfileId/)
assert.doesNotMatch(sidebar, /clearUnavailableComposerRuntimeSelectionField/)
assert.match(sidebar, /isModelCatalogLoaded=\{isModelCatalogLoaded\}/)
assert.match(sidebar, /model_profile_id: submissionModelProfileId \|\| undefined/)
assert.match(composerRuntimeSelection, /writeCanonicalComposerRuntimeSelection/)
assert.match(sidebar, /canonicalMessagesToGatewayEvents/)
assert.doesNotMatch(
  sidebar,
  /forward_messages[\s\S]{0,800}event:\s*["']assistant\.snapshot["']/
)
assert.match(canonicalMessageEvent, /messageType === "tool_result"/)
assert.match(canonicalMessageEvent, /normalizedCalls\.forEach/)
assert.match(sidebar, /response\.output\?\.trim\(\) && !hasForwardAssistantOutput/)
assert.match(history, /metadata_json\.web_view !== undefined/)
assert.match(apiClient, /pending-inputs\/resume/)
assert.match(apiClient, /pending-inputs\/clear/)
assert.match(sidebar, /res\.hold_reason/)
assert.match(sidebar, /res\.can_resume/)
assert.match(sidebar, /resumePendingInputs\(accessToken, conversationId, admissionGeneration, headId, retryUnknown\)/)
assert.match(sidebar, /clearPendingInputs\(accessToken, conversationId\)/)
assert.match(chatComposer, /canResumePreInputQueue/)
assert.match(chatComposer, /pendingHoldReasonKey\(displayedHoldReason, blockedPreInputErrorCode\)/)
assert.match(
  sidebar,
  /function refreshFailedConversationProjection[\s\S]{0,400}refreshPendingInputsForConversation/,
  "every failed terminal projection must refresh the authoritative pending queue"
)
const queueResume = sidebar.slice(sidebar.indexOf("  async function handleResumePreInputQueue()"), sidebar.indexOf("  async function handleClearPreInputQueue()"))
assert.match(queueResume, /await resumePendingInputs\(accessToken, conversationId, admissionGeneration, headId, retryUnknown\)/)
assert.match(queueResume, /refreshConversations\(\)/)
assert.match(queueResume, /refreshPendingInputsForConversation\(conversationId\)/)
assert.doesNotMatch(queueResume, /resumeConversationStream|is_live|while\s*\(/,
  "queue release must use the same snapshot reducer and run observer, never a second successor polling loop")
const ordinarySubmission = sidebar.slice(sidebar.indexOf("    const acceptSubmission ="), sidebar.indexOf("  async function handleSend()"))
assert.match(ordinarySubmission, /envelope\.type !== "receipt"/)
assert.doesNotMatch(ordinarySubmission, /ensureAssistantEntry|updateStreamStatus|activeRunIdRef|abortRef\.current/,
  "input ACK must not create a run, assistant output, or steal a running subscription")
assert.match(sidebar, /admission-snapshot/)
assert.match(chatComposer, /canStop/)

console.log("chat runtime architecture checks passed")

const resumedLiveBranch = sidebar.slice(
  sidebar.indexOf('if (resumedRunState === "streaming"'),
  sidebar.indexOf('if (resumedRunState === "failed"')
)
assert.match(resumedLiveBranch, /resumeConversationStream\(conversationId, response\.run_id, undefined, "human-resume"\)/)
assert.doesNotMatch(resumedLiveBranch, /recoverConversationEvents/,
  "successful human resume must attach live SSE instead of starting polling")
