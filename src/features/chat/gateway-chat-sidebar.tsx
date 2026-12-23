import { modelChoiceLabel } from "@/features/models/api/model-services"
import { useNewChatPermission } from "./model/use-new-chat-permission"
import { useDraftRunOptions } from "@/features/chat/model/use-draft-run-options"
import { ConversationReturnContext, NewSessionAction } from "@/app/dsh/frame-seats"
import { ConversationView } from "@/app/dsh/frame-seats"
import { ChildDocument } from "./components/session-panel"
import { pendingInputErrorKey } from "@/features/chat/model/pending-queue-presentation"
import { acceptsRunLifecycleEvent, selectConversationRunPresentation } from "./runtime/conversation-run-reducer"
import { MAX_FILE_REFERENCES, mergeReferences, removeImageFileReference, type WorkspaceFileReference } from "@/lib/workspace-file-reference"
import { flushSync } from "react-dom"
import { IMAGE_REFERENCE_REQUEST, IMAGE_REFERENCE_TARGET_PROBE, IMAGE_REFERENCE_TARGET_READY, type ImageReferenceRequest } from "@/lib/image-reference-events"
import { canAnalyzeImageInput } from "./model/capability-catalog-selection";
import { terminalPageKey, terminalRunKey, useSidebarReadReceipt } from "./model/use-sidebar-read-receipt"
import { foldedRows, precedingRow, readEarlierMessages } from "./runtime/earlier-messages"
import { captureConversationNavigation, conversationIdFromPath } from "@/routes/conversation-path"
import { useComposerDraft, useNewDraftGeneration, type PendingDraftAdmission, type SubmittedDraftInput } from "./model/use-composer-draft"
import { useImageAttachments } from "@/features/chat/model/use-image-attachments"
import { useFileAttachments } from "@/features/chat/model/use-file-attachments"
import { FileAttachmentUploads } from "@/features/chat/components/file-attachment-uploads"
import { quotePrompt, recallQuotedInput } from "@/lib/message-quotes"
import type { ComposerQuoteTarget } from "./components/chat-composer"
import { SelectedMessageQuote } from "@/features/chat/components/selected-message-quote"
import { useConversationExport } from "@/features/chat/model/use-conversation-export"
import { ConversationFeedbackDialog } from "@/features/chat/components/conversation-feedback-dialog"
import { ConversationPermissionSetting } from "@/features/chat/components/conversation-permission-setting"
import { ImageAttachments } from "@/features/chat/components/image-attachments"
import type { ImageReference } from "@/lib/api/images"
import { useRunObservationAccess } from "@/features/chat/use-run-observation-access"
import { ContextInjectionAccessProvider } from "@/features/chat/components/context-injection-access"
import { ConversationPageLoader } from "@/features/chat/model/conversation-page-loader"
import { useConversationStatistics } from "@/features/chat/model/use-conversation-statistics"
import { useApiResource } from "@/lib/app/use-api-resource"
import { sandboxEnvironmentChoices } from "@/lib/app/sandbox-environments"
import { createIdempotencyKey, requestApiJson } from "@/lib/api/base-client"
import type { ConversationTimelineAction, QueuedInputIdentity } from "@/features/chat/model/conversation-entry-reconciliation"
import { parseInputProgress } from "@/features/chat/model/input-progress"
import { isAgentReportInput, needsReportSource } from "@/features/chat/model/agent-report-turns"
import { useAgentReportTurns } from "@/features/chat/components/chat-process"
import { matchesConversationOperation } from "@/features/chat/model/conversation-operation-identity"
import { bindAssistantToHumanBoundary } from "@/features/chat/model/human-input-timeline"
import * as React from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { useSyncExternalStoreWithSelector } from "use-sync-external-store/shim/with-selector"
import { shallow } from "zustand/shallow"

import {
  SidebarContent,
  useSidebar,
} from "@/components/ui/sidebar"
import {
  finalizePane,
  getLatestToolByName,
  upsertToolInPane,
} from "@/features/chat/chat-pane-state"
import { AgentPlanPanel } from "@/features/chat/components/agent-plan-panel"
import { dismissPlanReview, selectPlanMode } from "@/features/chat/api/conversation-planning"
import { useConversationPlanning } from "@/features/chat/runtime/use-conversation-planning"
import { PlanReviewCard } from "@/features/chat/components/plan-review-card"
import { ConversationGoalControls, type ConversationGoalHandle } from "@/features/chat/components/conversation-goal"
import type { GoalRuntime } from "@/features/chat/api/conversation-goal"
import { GOAL_COMMAND_PREFIX, readGoalCommand } from "@/features/chat/model/goal-command"
import { joinChatInput, splitChatInput } from "@/features/chat/model/chat-input-references"
import { machineReferenceRequirement } from "@/features/chat/model/chat-input-links"
import type { AgentUserInputResponse } from "@/features/chat/components/agent-tool-renderers"
import {
  ChatComposer,
  type PreInputQueueItem,
} from "@/features/chat/components/chat-composer"
import { projectPluginApproval } from "./model/personal-plugin-install"
import { ChatMessageList, type ChatMessageListHandle } from "@/features/chat/components/chat-message-list"
import { ChatScrollBody } from "@/features/chat/components/chat-scroll-body"
import { ConversationStatisticsDock } from "@/features/chat/components/conversation-statistics"
import { ConversationTurnRail } from "@/features/chat/components/conversation-turn-rail"
import { useModelRetries } from "@/features/chat/model/use-model-retries"
import { unrepresentedModelAttempts } from "@/features/chat/model/conversation-model-measurements"
import { ConversationHeading, ConversationNavigation } from "@/app/dsh/conversation-header"
import { useConversationViews } from "@/app/dsh/workbench-profile"
import { DockActions } from "@/app/dsh/resource-actions"
import { SessionPanel } from "@/features/chat/components/session-panel"
import { ConversationTabs } from "@/features/chat/components/conversation-tabs"
import { usePackageToolRevision, useWorkbenchPluginCatalog, useWorkbenchContributions } from "@/features/plugins/workbench-plugin-api"
import { WorkbenchPluginDocument } from "@/features/plugins/workbench-plugin-view"
import {
  createEmptySubagent,
  createMessageId,
  hasAssistantEntryContent,
  isSubScope,
  isToolEvent,
} from "@/features/chat/gateway-chat-helpers"
import type {
  AssistantEntry,
  ApprovalEntry,
  ChatEntry,
  UserEntry,
  StreamStatus,
  SubagentView,
  SystemEntry,
} from "@/features/chat/gateway-chat-types"
import {
  createAssistantEntry,
  findLatestConversationRuntimeSelection,
  findAssistantEntryIdForRun,
  getLiveConversationRun,
  mapConversationMessagesToEntries,
  reconcilePendingUserInput,
  reconcilePendingApproval,
} from "@/features/chat/model/chat-history"
import { chatWindowEntries, contextRecordEntry, readContextRecordEvent } from "@/features/chat/model/context-records"
import { compactConversation, getContextRecords } from "@/features/chat/api/context-records"
import {
  hasCanonicalAssistantHandoff,
  projectAcceptedRunStatus,
  reduceConversationTimeline,
  type CanonicalAssistantHandoff,
} from "@/features/chat/model/conversation-entry-reconciliation"
import {
  ConversationWindowCache,
  type ConversationWindowSnapshot,
} from "@/features/chat/model/conversation-window-cache"
import {
  canonicalMessagesToGatewayEvents,
  hasCanonicalAssistantOutput,
} from "@/features/chat/model/canonical-message-event"
import {
  approvalNeedFromEvent,
  approvalNeedFromRaw,
  buildConversationTitle,
  objectValue,
  parsePendingInputId,
  userInputNeedFromEvent,
  userInputNeedFromRaw,
} from "@/features/chat/model/chat-parsing"
import {
  clearConversationResumeState,
  readConversationResumeState,
  writeConversationResumeState,
} from "@/features/chat/model/conversation-resume"
import {
  getConversationRunLifecycle,
  getConversationRuntimeStatus,
  getLiveRunResumeCursor,
} from "@/features/chat/model/conversation-runtime-status"
import {
  eventBelongsToConversation,
  getConversationEventIdentity,
  isConversationScopedEvent,
} from "@/features/chat/model/conversation-event-routing"
import { shouldApplyConversationProjection } from "@/features/chat/model/conversation-projection"
import { commitConversationSelection } from "@/features/chat/model/conversation-selection"
import { notifyWorkspaceOutputEvent, notifyWorkspaceOutputMessages } from "@/features/chat/model/workspace-tool-events"
import { findEligibleTrialAnswer } from "@/features/chat/model/agent-trial-verdict"
import {
  agentNodeManagementTargetKey,
} from "@/features/chat/model/agent-node-management"
import {
  publishAgentEvolutionChanged,
  subscribeAgentEvolutionChanged,
} from "@/features/chat/model/agent-evolution-invalidation"
import {
  commitAcceptedComposerRuntimeSelection,
  readCachedComposerRuntimeSelection,
  reconcileCanonicalComposerRuntimeSelection,
  resolveConfirmedComposerModelProfileId,
  writeComposerRuntimeSelectionDraft,
  writeRecentComposerRuntimeSelection,
  type ComposerModelSelection,
} from "@/features/chat/model/composer-runtime-selection"
import {
  projectConversationOutputEvent,
  projectConversationUserInputNeed,
} from "@/features/chat/runtime/conversation-event-projector"
import { ChatRuntimeStore } from "@/features/chat/runtime/chat-runtime-store"
import { ConversationRuntimeController } from "@/features/chat/runtime/conversation-runtime-controller"
import {
  browserVisualSchedulerHost,
  VisualUpdateScheduler,
  type VisualUpdatePriority,
} from "@/features/chat/runtime/visual-update-scheduler"
import { mergeAssistantDeltaEvents } from "@/features/chat/runtime/assistant-event-coalescing"
import { useAppSession } from "@/features/auth/app-session"
import type { ConversationRunSummary, ConversationWorkingDirectory } from "@/lib/api/api-client"
import {
  approveSandboxApproval,
  clearPendingInputs,
  deletePendingInput,
  getConversation,
  getConversationPreferences,
  getCapabilityExposureDraft,
  getConversationEvents,
  getConversationMessages,
  getAgentEvolutionProjection,
  getPendingInputs,
  listModelProfiles,
  listConversationCapabilityCatalog,
  listSandboxWorkspaceEnvironments,
  promotePendingInput,
  rejectSandboxApproval,
  resumeRunWithApproval,
  resumeRunWithUserInput,
  resumePendingInputs,
  stopConversationRun,
  subscribeConversationEvents,
  streamConversationSend,
  setAgentIterationRequested,
  setConversationCapabilityExposure,
  updateAgentDefinitionTrial,
  type AgentEvolutionProjection,
  type CapabilityExposurePolicy,
  type CapabilityExposureSelection,
  type CapabilityCatalogEntry,
  type Conversation,
  type ResumeRunResponse,
} from "@/features/chat/api/chat-api"
import {
  capabilityExposureForSubmission,
  reconcileCapabilityExposureDraftPolicy,
} from "@/features/chat/model/capability-exposure-draft"
import {
  isActionablePreInput,
} from "@/features/chat/model/pending-input"
import { hasUnsettledConversationInput } from "@/lib/api/chat/conversation-admission"
import { normalizeAppError } from "@/lib/app/api-errors"
import { confirm } from "@/lib/app/confirm"
import { useActionScope } from "@/lib/app/use-action-scope"
import { WorkingDirectoryPicker } from "@/app/dsh/working-directory-picker"
import { notify } from "@/lib/app/notifications"
import {
  BACKGROUND_CONVERSATION_REFRESH_INTERVAL_MS,
  useActivePageRefresh,
  usePageActive,
} from "@/lib/app/page-activity"
import type {
  GatewayChatStreamEnvelope,
  GatewayChatStreamEvent,
} from "@/lib/api/chat/gateway-events"
import { i18n } from "@/lib/i18n/i18n"

const ConversationTrajectory = React.lazy(() => import("./components/conversation-trajectory").then(module => ({ default: module.ConversationTrajectory })))

function formatSendErrorMessage(message: string) {
  switch (message.trim()) {
    case "no_available_model": return i18n.t("chat.gateway.noModel")
    case "unsupported_model_reasoning_effort": return i18n.t("chat.composer.reasoningEffortUnavailable")
    case "selected sandbox is currently unavailable": return i18n.t("sandboxMachine.needsMachine")
    case "sandbox unavailable": return i18n.t("sandboxMachine.checkAccess")
    default: return message
  }
}

const INITIAL_RENDERED_ENTRY_COUNT = 40
const RENDERED_ENTRY_INCREMENT = 30
const CONVERSATION_MESSAGES_PAGE_LIMIT = 40
const TERMINAL_HANDOFF_RETRY_DELAYS_MS = [0, 120, 350, 900] as const
const STREAM_RECOVERY_DELAY_MS = 1200

function terminalCanonicalMessageSeqEnd(event: GatewayChatStreamEvent) {
  const raw = event.metadata?.canonical_message_seq_end
  const sequence =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && raw.trim()
        ? Number(raw)
        : Number.NaN
  return Number.isSafeInteger(sequence) ? sequence : null
}

function latestPlanTool(entries: ChatEntry[], runId: string | null) {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (entry.role !== "assistant" || (entry.runId ?? null) !== runId) continue
    const tool = getLatestToolByName(entry.pane, "update_plan")
    if (tool) return tool
  }
  return null
}

function findToolInEntries(entries: ChatEntry[], toolId: string, runId: string) {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (entry.role !== "assistant") continue
    const mainTool = entry.pane.tools[toolId]
    if (mainTool?.runId === runId) return mainTool
    for (const subagentId of entry.subagentOrder) {
      const subagentTool = entry.subagents[subagentId]?.tools[toolId]
      if (subagentTool?.runId === runId) return subagentTool
    }
  }
  return null
}

type GatewayChatSidebarProps = {
  visible?: boolean
  headerTarget?: HTMLElement | null
  navigationTarget?: HTMLElement | null
  presetDraft?: string | null
  onReveal?: (id?: string | null) => void
  onNewChat?: (directoryDraft?: string) => boolean | void | Promise<false | void>
  isFullScreen: boolean
}

type AssistantEntryUpdater = (
  entry: AssistantEntry | undefined
) => AssistantEntry | null

type AssistantVisualUpdate =
  | {
      kind: "updater"
      updater: AssistantEntryUpdater
      runId: string | null
    }
  | {
      kind: "event"
      event: GatewayChatStreamEvent
      runId: string | null
    }

function mergeAssistantVisualUpdate(
  previous: AssistantVisualUpdate,
  next: AssistantVisualUpdate
): AssistantVisualUpdate | null {
  if (
    previous.kind !== "event" ||
    next.kind !== "event" ||
    previous.runId !== next.runId
  ) {
    return null
  }
  const mergedEvent = mergeAssistantDeltaEvents(previous.event, next.event)
  if (!mergedEvent) return null
  return {
    kind: "event",
    runId: next.runId,
    event: mergedEvent,
  }
}

// Keep keystrokes out of the timeline while sharing the same draft with uploads and admission.
function DraftChatComposer({ draft, ...props }: Omit<React.ComponentProps<typeof ChatComposer>, "composer" | "onComposerChange"> & {
  draft: ReturnType<typeof useComposerDraft>["identity"]
}) {
  const text = React.useSyncExternalStore(draft.subscribe, draft.getText)
  return <ChatComposer {...props} composer={text} onComposerChange={draft.setText} />
}

export function GatewayChatSidebar({
  visible = true,
  presetDraft,
  headerTarget,
  navigationTarget,
  onReveal,
  onNewChat,
  isFullScreen,
}: GatewayChatSidebarProps) {
  useTranslation()
  const dock = React.useContext(DockActions)
  const bundledViews = useConversationViews()
  const [viewStack, setViewStack] = React.useState<HTMLDivElement | null>(null)
  const recordComposerHeight = React.useCallback((height: number) => {
    viewStack?.style.setProperty("--chat-composer-height", `${height}px`)
  }, [viewStack])
  const { setOpen } = useSidebar()
  const {
    accessToken,
    currentSessionId,
    currentUser,
    workspaces,
    conversations,
    currentSubagent,
    workingDirectories,
    registerDirectory,
    directoryMoves,
    directoryBlocked,
    manuallyUnreadRun,
    currentConversationId,
    createConversation,
    forkConversation,
    getConversationSelectionIdentity,
    selectionVersion: imageReferenceSelectionVersion,
    selectConversation,
    refreshConversations,
    renameConversation,
    updateSidebar,
  } = useAppSession()

  // Storage for uploads is independent of the Agent's user-scoped Workspace access.
  const attachmentWorkspace = workspaces.find(space => space.workspace_type === "personal") ?? null

  const [newDraftGeneration, advanceNewDraft] = useNewDraftGeneration(currentSessionId)
  const pluginDraft = presetDraft?.startsWith("plugin-")
  const directoryDraft = presetDraft?.startsWith("directory-")
  const newDraftIdentity = !presetDraft ? `new:${newDraftGeneration}`
    : directoryDraft ? presetDraft
    : `${pluginDraft ? "plugin" : "automation"}:${presetDraft}`
  React.useLayoutEffect(() => {
    const reset = (event: Event) => {
      if ((event as CustomEvent<string>).detail === currentSessionId) advanceNewDraft()
    }
    window.addEventListener("ineffable:draft:reset", reset)
    return () => window.removeEventListener("ineffable:draft:reset", reset)
  }, [currentSessionId, advanceNewDraft])
  const { entry: runDraft, options: draftOptions, setDirectory: setDraftWorkingDirectory, reservedId } =
    useDraftRunOptions(currentSessionId, newDraftIdentity)
  const draftWorkingDirectory = draftOptions.directory
  const activeDraft = !currentConversationId && draftWorkingDirectory && draftWorkingDirectory.sessionId === currentSessionId &&
    draftWorkingDirectory.draftGeneration === newDraftIdentity ? draftWorkingDirectory : null
  const draftDirectory = workingDirectories.find(directory => directory.id === activeDraft?.directoryId)
  const [composerDomHandoff, setComposerDomHandoff] = React.useState<{ conversationId: string; identity: string } | null>(null)
  const reservedDraft = runDraft.reservation
  const submissionLifecycleRef = React.useRef(0)
  const [forkingReply, setForkingReply] = React.useState<{
    sessionId: string; version: number; messageSeq: number
  } | null>(null)
  const forkRequestRef = React.useRef<typeof forkingReply>(null)
  const manualCompactionRequest = React.useRef<{ conversation: string; session: string; modelProfileId: string; id: string; pending: boolean } | null>(null)
  const goalControls = React.useRef<ConversationGoalHandle>(null)
  const [goalChangeVersion, refreshGoal] = React.useReducer((version: number) => version + 1, 0)
  const planSelectionBusy = React.useRef(false)
  const [compactingConversation, setCompactingConversation] = React.useState<string | null>(null)
  const runtimePreferenceRevisionRef = React.useRef(0)
  React.useLayoutEffect(() => {
    submissionLifecycleRef.current += 1
    return () => { submissionLifecycleRef.current += 1 }
  }, [])
  const sendViewRef = React.useRef({ generation: 0, session: currentSessionId, workspace: attachmentWorkspace?.id, conversation: currentConversationId })
  const observedSendViewRef = React.useRef({ session: currentSessionId, workspace: attachmentWorkspace?.id, conversation: currentConversationId })
  if (observedSendViewRef.current.session !== currentSessionId || observedSendViewRef.current.workspace !== attachmentWorkspace?.id || observedSendViewRef.current.conversation !== currentConversationId) {
    // A synchronous selection already fenced the old view. Its ensuing React
    // commit must not invalidate the send that initiated that same handoff.
    const alreadySelected = sendViewRef.current.session === currentSessionId && sendViewRef.current.workspace === attachmentWorkspace?.id && sendViewRef.current.conversation === currentConversationId
    sendViewRef.current = { generation: sendViewRef.current.generation + (alreadySelected ? 0 : 1), session: currentSessionId, workspace: attachmentWorkspace?.id, conversation: currentConversationId }
    observedSendViewRef.current = { session: currentSessionId, workspace: attachmentWorkspace?.id, conversation: currentConversationId }
  }
  const selectedDraftRef = React.useRef(newDraftIdentity)
  React.useLayoutEffect(() => {
    if (!currentConversationId && selectedDraftRef.current !== newDraftIdentity) {
      sendViewRef.current.generation++
      setIsSubmittingInput(false)
    }
    selectedDraftRef.current = newDraftIdentity
  }, [currentConversationId, newDraftIdentity])
  const imageDraft = useImageAttachments(`${currentSessionId}:${currentConversationId ?? newDraftIdentity}:${attachmentWorkspace?.id}`, accessToken, attachmentWorkspace?.id, currentSessionId ?? "signed-out")
  React.useEffect(() => {
    const ownsSelection = () => {
      const current = getConversationSelectionIdentity()
      return current.sessionId === currentSessionId && current.version === imageReferenceSelectionVersion
    }
    const acceptReference = (event: Event) => {
      const request = event as ImageReferenceRequest
      if (request.defaultPrevented || !imageDraft.enabled || imageDraft.items.length >= 4 ||
          request.detail.sessionId !== currentSessionId ||
          request.detail.version !== imageReferenceSelectionVersion || !ownsSelection()) return
      imageDraft.addReference(request.detail.image)
      request.preventDefault()
      if (onReveal) onReveal()
      else setOpen(true)
    }
    const probe = (event: Event) => { if (ownsSelection()) event.preventDefault() }
    window.addEventListener(IMAGE_REFERENCE_REQUEST, acceptReference)
    window.addEventListener(IMAGE_REFERENCE_TARGET_PROBE, probe)
    window.dispatchEvent(new Event(IMAGE_REFERENCE_TARGET_READY))
    return () => {
      window.removeEventListener(IMAGE_REFERENCE_REQUEST, acceptReference)
      window.removeEventListener(IMAGE_REFERENCE_TARGET_PROBE, probe)
    }
  }, [currentSessionId, getConversationSelectionIdentity, imageReferenceSelectionVersion, imageDraft, setOpen, onReveal])
  const composerDraft = useComposerDraft(currentSessionId, currentConversationId ?? newDraftIdentity,
    !currentConversationId && presetDraft && !directoryDraft ? i18n.t(pluginDraft ? "pluginHub.prompt" : "automation.fromConversationPrompt") : "")
  const { identity: draftIdentity, setText: setComposer } = composerDraft
  const hasNewDraftText = React.useSyncExternalStore(draftIdentity.subscribe,
    () => !currentConversationId && Boolean(draftIdentity.getText()))
  function acceptAttachment(file: WorkspaceFileReference) {
    const draft = splitChatInput(composerDraft.identity.getText(), i18n.t("chat.composer.skillReference"))
    const references = mergeReferences(draft.fileReferences, [file])
    if (references.length > MAX_FILE_REFERENCES) throw new Error(i18n.t("fileReferences.limit"))
    setComposer(joinChatInput({ ...draft, fileReferences: references }))
  }
  const fileUploads = useFileAttachments({
    scope: `${currentSessionId}:${currentConversationId ?? newDraftIdentity}:${attachmentWorkspace?.id}`,
    token: accessToken, workspace: attachmentWorkspace?.id, session: currentSessionId, conversation: currentConversationId,
    draftGeneration: presetDraft ? null : newDraftGeneration,
    selection: getConversationSelectionIdentity,
    accept: acceptAttachment,
  })
  const [entries, setEntries] = React.useState<ChatEntry[]>([])
  const [streamStatus, setStreamStatus] = React.useState<StreamStatus>("idle")
  const [isLoadingMessages, setIsLoadingMessages] = React.useState(false)
  const [isLoadingOlderEntries, setIsLoadingOlderEntries] = React.useState(false)
  const [olderReadCount, setOlderReadCount] = React.useState(0)
  const [olderMessagesError, setOlderMessagesError] = React.useState<string | null>(null)
  const [renderedEntryLimit, setRenderedEntryLimit] = React.useState(
    INITIAL_RENDERED_ENTRY_COUNT
  )
  const [olderMessagesCursor, setOlderMessagesCursor] = React.useState<string | null>(null)
  const [hasOlderMessages, setHasOlderMessages] = React.useState(false)
  const [hydratedConversationId, setHydratedConversationId] = React.useState<string | null>(null)
  const [hydratedTranscriptRun, setHydratedTranscriptRun] = React.useState<string | null>(null)
  const [displayedConversationId, setDisplayedConversationId] = React.useState<
    string | null
  >(null)
  const [modelSelection, setModelSelection] = React.useState<ComposerModelSelection>({ modelProfileId: "" })
  const { modelProfileId: selectedModelProfileId, reasoningEffort: selectedReasoningEffort } = modelSelection
  const [configuredSandboxEnvironmentId, setConfiguredSandboxEnvironmentId] = React.useState("")
  // An unconfirmed request replays the original payload, including the
  // explicit absence of a machine. Its visible destination must match.
  const pendingTarget = composerDraft.pending?.payload
  const selectedSandboxEnvironmentId = pendingTarget ? pendingTarget.sandbox?.environment_id ?? ""
    : draftDirectory ? activeDraft?.sandboxOverride ?? draftDirectory.environment_id : configuredSandboxEnvironmentId
  const reservedConversation = pendingTarget?.conversation_id ?? (currentConversationId ? null : reservedId)
  const draftPermission = useNewChatPermission(accessToken ?? "", currentSessionId, !currentConversationId,
    selectedSandboxEnvironmentId, reservedConversation, draftOptions)
  const reloadDraftPreferences = draftPermission.reload
  const draftReadOnly = draftPermission.readOnly
  const [permissionWrites, setPermissionWrites] = React.useState<ReadonlySet<string>>(new Set())
  const permissionOwner = JSON.stringify([currentSessionId, currentConversationId])
  const directoryOwner = JSON.stringify([currentSessionId, currentConversationId ?? newDraftIdentity])
  const directoryScope = JSON.stringify([directoryOwner, imageReferenceSelectionVersion])
  const captureDirectory = useActionScope(JSON.stringify([directoryScope, selectedSandboxEnvironmentId]))
  const [directoryBrowser, setDirectoryBrowser] = React.useState<string | null>(null)
  const [directoryWrites, setDirectoryWrites] = React.useState<ReadonlySet<string>>(new Set())
  const directoryMove = currentConversationId ? directoryMoves.get(currentConversationId) : undefined
  const directoryUnconfirmed = directoryMove?.phase === "unconfirmed"
  const savingDirectory = directoryWrites.has(directoryOwner) || directoryMove?.phase === "moving"
  const savingPermissions = permissionWrites.has(permissionOwner) || savingDirectory || directoryUnconfirmed
  const awaitingRuntimeSelection = React.useMemo(() => {
    if (!currentConversationId || currentConversationId === hydratedConversationId) return false
    if (typeof window === "undefined") return true
    const cached = readCachedComposerRuntimeSelection(window.localStorage, currentConversationId)
    return !cached.modelProfileId ||
      cached.modelProfileId !== selectedModelProfileId ||
      cached.reasoningEffort !== selectedReasoningEffort ||
      cached.sandboxEnvironmentId !== selectedSandboxEnvironmentId
  }, [currentConversationId, hydratedConversationId, selectedModelProfileId, selectedReasoningEffort, selectedSandboxEnvironmentId])
  const [capabilityExposureSelection, setCapabilityExposureSelection] =
    React.useState<CapabilityExposureSelection | null>(null)
  const [capabilityExposurePolicy, setCapabilityExposurePolicy] =
    React.useState<CapabilityExposurePolicy | null>(null)
  const [capabilityExposureDraftStatus, setCapabilityExposureDraftStatus] =
    React.useState<"idle" | "loading" | "ready" | "error">("idle")
  const [capabilityExposureDraftRevision, setCapabilityExposureDraftRevision] =
    React.useState(0)
  const [capabilityCatalog, setCapabilityCatalog] = React.useState<
    CapabilityCatalogEntry[]
  >([])
  const [capabilitySkills, setCapabilitySkills] = React.useState<NonNullable<Awaited<ReturnType<typeof listConversationCapabilityCatalog>>["skills"]>>([])
  const [catalogOpen, setCatalogOpen] = React.useState(false)
  const [capabilityCatalogStatus, setCapabilityCatalogStatus] = React.useState<
    "idle" | "loading" | "ready" | "error"
  >("idle")
  const [capabilityCatalogRevision, setCapabilityCatalogRevision] = React.useState(0)
  const capabilityCatalogRequestRef = React.useRef(0)
  const capabilityExposurePolicyRequestRef = React.useRef(0)
  const capabilityExposureDraftDirtyRef = React.useRef(false)
  const conversationReturn = React.useContext(ConversationReturnContext)
  const reportConversationDraft = conversationReturn?.setHasDraft
  const hasDraftContent = Boolean(hasNewDraftText || imageDraft.items.length || fileUploads.items.length || activeDraft)
  React.useLayoutEffect(() => {
    reportConversationDraft?.(!currentConversationId && (hasDraftContent || capabilityExposureDraftDirtyRef.current))
  }, [reportConversationDraft, currentConversationId, hasDraftContent, capabilityExposureSelection])
  const capabilityExposureSelectionRef = React.useRef(
    capabilityExposureSelection
  )
  // Only a server response can advance this baseline; optimistic drafts cannot.
  const capabilityExposureConfirmedRef = React.useRef<CapabilityExposureSelection | null>(null)
  const capabilityExposureSaveRevisionRef = React.useRef(0)
  const capabilityExposureConfirmedRevisionRef = React.useRef(0)
  const capabilityExposurePendingSavesRef = React.useRef(new Map<number, number>())
  const capabilityExposurePolicyRef = React.useRef(capabilityExposurePolicy)
  const capabilityExposureSaveChainRef = React.useRef<Promise<void>>(
    Promise.resolve()
  )
  const observationAccess = useRunObservationAccess(accessToken,currentConversationId)
  type TrajectoryFocus = { row: string; call?: string }
  const [selectedViews, setSelectedViews] = React.useState(() => {
    const selected = new Map<string, { view: string; focus?: TrajectoryFocus }>()
    const requested = conversationIdFromPath(window.location.pathname)
    if (requested && new URLSearchParams(window.location.search).get("view") === "trajectory") {
      selected.set(requested, { view: "trajectory" })
    }
    return selected
  })
  const selectedView = currentConversationId ? selectedViews.get(currentConversationId) : undefined
  const nativeCatalog = useWorkbenchPluginCatalog(visible && !!currentConversationId)
  const packageToolRevision = usePackageToolRevision()
  const { views: registeredViews, pageSize: activityPageSize, reload: reloadPackages, loaded: packagesLoaded } = useWorkbenchContributions()
  const nativeViews = registeredViews.map(view => ({ id: view.key, label: view.name }))
  const extraViews = [...bundledViews, ...nativeViews]
  const nativeView = registeredViews.find(view => view.key === selectedView?.view)
  const extensionView = extraViews.find(view => view.id === selectedView?.view)
  const trajectoryOpen = selectedView?.view === "trajectory"
  const activeView = trajectoryOpen ? "trajectory" : extensionView?.id ?? "chat"
  const readingDialogue = activeView === "chat"
  const selectView = React.useCallback((id: string, view: string, focus?: TrajectoryFocus) => {
    setSelectedViews(current => {
      if (!focus && (current.get(id)?.view ?? "chat") === view) return current
      const next = new Map(current)
      next.delete(id)
      if (view !== "chat") next.set(id, { view, focus })
      if (next.size > 128) {
        const first = next.keys().next()
        if (!first.done) next.delete(first.value)
      }
      return next
    })
  }, [])
  React.useEffect(() => {
    if (currentConversationId && packagesLoaded && selectedView?.view.startsWith("native:") && !nativeView) {
      selectView(currentConversationId, "chat")
    }
  }, [currentConversationId, packagesLoaded, nativeView, selectView, selectedView])
  const openTrajectory = React.useCallback((id: string, focus?: TrajectoryFocus) => {
    selectView(id, "trajectory", focus)
  }, [selectView])
  const inspectRun = React.useCallback((_runId: string, row: string, call: string) => {
    if (currentConversationId) openTrajectory(currentConversationId, { row, call })
  }, [currentConversationId, openTrajectory])
  const openDialogue = React.useCallback(() => {
    if (currentConversationId) selectView(currentConversationId, "chat")
  }, [currentConversationId, selectView])
  const [childView,setChildView]=React.useState<{conversation:string;agent:string}|null>(null)
  React.useEffect(()=>{
    const show = (event: Event) => {
      const target = (event as CustomEvent<{ conversation: string; agent: string }>).detail
      if (target.conversation !== currentConversationId) return
      setChildView(target)
      openTrajectory(target.conversation)
    }
    window.addEventListener("ineffable:inspect-child",show);return ()=>window.removeEventListener("ineffable:inspect-child",show)
  }, [currentConversationId, openTrajectory])
  const pendingJump = React.useRef<{
    conversation: string
    key: string
    selection: ReturnType<typeof getConversationSelectionIdentity>
  } | null>(null)
  React.useLayoutEffect(() => {
    const jump = pendingJump.current
    if (!jump) return
    if (jump.conversation !== currentConversationId) { pendingJump.current = null; return }
    if (!readingDialogue || !visible) return
    pendingJump.current = null
    const raf = requestAnimationFrame(() => {
      const selection = getConversationSelectionIdentity()
      if (selection.sessionId === jump.selection.sessionId && selection.version === jump.selection.version) {
        rowWindowRef.current?.restoreAnchor(jump.key, 0)
        document.getElementById("workbench-chat-tab")?.focus({ preventScroll: true })
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [readingDialogue, visible, currentConversationId, getConversationSelectionIdentity])
  const [inspectedRun, setInspectedRun] = React.useState<{ conversationId: string; runId: string } | null>(null)
  if (inspectedRun && inspectedRun.conversationId !== currentConversationId) setInspectedRun(null)
  const [agentEvolution, setAgentEvolution] = React.useState<AgentEvolutionProjection | null>(null)
  const [agentIterationRequested, setAgentIterationRequestedState] = React.useState(false)
  const [agentIterationConversationId, setAgentIterationConversationId] =
    React.useState<string | null>(null)
  const [isAgentIterationResolved, setIsAgentIterationResolved] = React.useState(false)
  const [isAgentIterationLoading, setIsAgentIterationLoading] = React.useState(false)
  const [trialVerdictBusy, setTrialVerdictBusy] = React.useState<
    "accept" | "rollback" | null
  >(null)

  const reportChatError = React.useCallback(
    (
      caught: unknown,
      fallbackMessage: string,
      title: string,
      options?: { toast?: boolean; format?: (message: string) => string }
    ) => {
      const appError = normalizeAppError(caught, { fallbackMessage })
      const pendingErrorKey = pendingInputErrorKey(appError.cause)
      const message = pendingErrorKey ? i18n.t(pendingErrorKey) : options?.format
        ? options.format(appError.message)
        : appError.message
      if (options?.toast ?? true) {
        notify.error({
          title,
          description: message,
        })
      }
      return message
    },
    []
  )

  // Submission ACK ownership is separate from an already admitted run's stream.
  const pendingSubmissionRef = React.useRef<{ generation: number } | null>(null)
  const runtimeStoreRef = React.useRef(new ChatRuntimeStore())
  const runtimeControllerRef = React.useRef(
    new ConversationRuntimeController(runtimeStoreRef.current)
  )
  const selectedRuntime = useSyncExternalStoreWithSelector(
    React.useCallback((listener: () => void) => runtimeStoreRef.current.subscribe(listener), []),
    () => currentConversationId ? runtimeStoreRef.current.get(currentConversationId) : null,
    () => null,
    selectConversationRunPresentation,
    shallow,
  )
  const planning = useConversationPlanning({ sessionId: currentSessionId, accessToken,
    conversation: currentConversationId, runId: selectedRuntime?.currentRun?.id ?? null, visible })
  const runProjection = React.useSyncExternalStore(
    React.useCallback((listener: () => void) => runtimeStoreRef.current.subscribe(listener), []),
    () => runtimeStoreRef.current.getRunProjection(),
    () => runtimeStoreRef.current.getRunProjection()
  )
  const observedConversations = React.useMemo(() => currentSubagent ? [...conversations, currentSubagent] : conversations, [conversations, currentSubagent])
  const projectedConversations = React.useMemo(() => observedConversations.map(conversation => {
    const run = runProjection.getRun(conversation.id)
    const admission = runProjection.getAdmission(conversation.id) ?? conversation.admission
    return { ...conversation, admission, ...(run ? { current_run: run, current_run_id: run.id } : {}) }
  }), [observedConversations, runProjection])
  const compactingRunId = selectedRuntime?.compacting ? selectedRuntime.runId : null
  React.useEffect(() => {
    for (const conversation of observedConversations) runtimeStoreRef.current.dispatch(conversation.id, {
      type: "run-snapshot", run: conversation.current_run ?? null, admission: conversation.admission,
    })
  }, [observedConversations])
  const entriesRef = React.useRef<ChatEntry[]>([])
  const displayedConversationIdRef = React.useRef<string | null>(null)
  const conversationWindowCacheRef = React.useRef(new ConversationWindowCache())
  const assistantEntryIdRef = React.useRef<string | null>(null)
  const [assistantVisualScheduler] = React.useState(
    () =>
      new VisualUpdateScheduler<AssistantVisualUpdate>(
      browserVisualSchedulerHost(),
      (updates) => {
        setEntries((current) =>
          updates.reduce(
            (nextEntries, update) => {
              const updater =
                update.kind === "updater"
                  ? update.updater
                  : (entry: AssistantEntry | undefined) =>
                      projectConversationOutputEvent(
                        entry,
                        update.event,
                        update.runId
                      )
              return applyAssistantEntryUpdate(nextEntries, updater, update.runId,
                update.kind === "event" ? objectValue(update.event.metadata)?.response_to_message_seq : undefined)
            },
            current
          )
        )
      },
      80,
      mergeAssistantVisualUpdate
    )
  )
  const activeStreamConversationIdRef = React.useRef<string | null>(null)
  const activeRunIdRef = React.useRef<string | null>(null)
  const terminalEventSeenRef = React.useRef(false)
  const recoveryInFlightRef = React.useRef(false)
  const recoveryRequestIdRef = React.useRef(0)
  const recoveryTimerRef = React.useRef<number | null>(null)
  const recoveryFailureNotifiedRef = React.useRef<string | null>(null)
  const catchupInFlightRef = React.useRef(false)
  const conversationSeqRef = React.useRef(new Map<string, number>())
  const currentConversationIdRef = React.useRef<string | null>(currentConversationId)
  const humanInputSubmissionGenerationRef = React.useRef(0)
  const agentEvolutionWorkspaceIdRef = React.useRef<string | undefined>(undefined)
  const hydratedConversationIdRef = React.useRef<string | null>(hydratedConversationId)
  const streamStatusRef = React.useRef<StreamStatus>("idle")
  const skipNextConversationSyncRef = React.useRef<string | null>(null)
  const messageProjectionRequestRef = React.useRef(0)
  const historyFailureNotifiedRef = React.useRef<string | null>(null)
  const agentEvolutionRequestRef = React.useRef(0)
  const pendingAgentIterationHandoffsRef = React.useRef(
    new Map<string, { requested: boolean }>()
  )
  const workspaceObservationsRef = React.useRef({ session: currentSessionId, seen: new Set<string>() })
  if (workspaceObservationsRef.current.session !== currentSessionId) {
    workspaceObservationsRef.current = { session: currentSessionId, seen: new Set<string>() }
  }
  const observedWorkspaceChanges = workspaceObservationsRef.current.seen
  const quoteTarget = React.useRef<ComposerQuoteTarget>(null)
  const scrollViewportRef = React.useRef<HTMLDivElement | null>(null)
  const rowWindowRef = React.useRef<ChatMessageListHandle>(null)
  const autoStickToBottomRef = React.useRef(true)
  const userScrollDirectionRef = React.useRef<"up" | "down" | null>(null)
  const lastViewportScrollTopRef = React.useRef(0)
  const pendingScrollRestoreRef = React.useRef<
    ConversationWindowSnapshot["scrollAnchor"] | null
  >(null)
  const pendingOlderLoadMetricsRef = React.useRef<{ reveal?: string } | null>(null)
  const earlierReadRef = React.useRef<AbortController | null>(null)
  React.useEffect(() => () => earlierReadRef.current?.abort(), [currentConversationId, currentSessionId])
  const resetEarlierRead = React.useCallback(() => {
    pendingOlderLoadMetricsRef.current = null
    earlierReadRef.current?.abort()
    earlierReadRef.current = null
    setOlderReadCount(0)
    setOlderMessagesError(null)
    setIsLoadingOlderEntries(false)
  }, [])
  const backgroundRefreshInFlightRef = React.useRef(false)
  const [showScrollToBottom, setShowScrollToBottom] = React.useState(false)
  const pendingInputProjectionRef = React.useRef<{ conversationId: string; inputs: QueuedInputIdentity[] } | null>(null)
  const pendingInputRequestRef = React.useRef(0)
  const reduceCurrentTimeline = React.useCallback((current: ChatEntry[], action: ConversationTimelineAction) => {
    const snapshot = pendingInputProjectionRef.current
    const conversationId = currentConversationIdRef.current
    const run = conversationId ? runtimeStoreRef.current.getRunProjection().getRun(conversationId) : null
    const entries = reduceConversationTimeline(current, action, snapshot?.conversationId === conversationId ? snapshot.inputs : [])
    if (action.type === "hydrate" && run?.status === "awaiting_human") {
      const pending = approvalNeedFromRaw(run.pending_need, { runId: run.id, sessionKey: null })
      const localReview = pending?.planReview ? current.find((entry): entry is ApprovalEntry =>
        entry.role === "approval" && entry.id === pending.id &&
          (entry.status === "approving" || entry.status === "rejecting" || entry.status === "error")) : null
      if (localReview) return projectAcceptedRunStatus(reconcilePendingApproval(entries, localReview), run)
    }
    return projectAcceptedRunStatus(entries, run)
  }, [])
  const [preInputQueue, setPreInputQueue] = React.useState<PreInputQueueItem[]>([])
  const [blockedPreInputErrorCode, setBlockedPreInputErrorCode] = React.useState<string | null>(null)
  const [pendingQueueHoldReason, setPendingQueueHoldReason] = React.useState<string | null>(null)
  const [canResumePreInputQueue, setCanResumePreInputQueue] = React.useState(false)
  const [pendingQueueAction, setPendingQueueAction] = React.useState<
    "idle" | "resuming" | "clearing" | "guiding"
  >("idle")
  const [viewSubmitting, setIsSubmittingInput] = React.useState(false)
  const isSubmittingInput = viewSubmitting || composerDraft.submitting
  React.useEffect(() => { setIsSubmittingInput(false) }, [currentSessionId, attachmentWorkspace?.id])
  const applyConversationWindow = React.useCallback(
    (
      conversationId: string | null,
      snapshot: ConversationWindowSnapshot | null
    ) => {
      resetEarlierRead()
      setHydratedTranscriptRun(null)
      const nextEntries = snapshot?.entries ?? []
      entriesRef.current = nextEntries
      displayedConversationIdRef.current = conversationId
      hydratedConversationIdRef.current = snapshot ? conversationId : null
      setEntries(nextEntries)
      setDisplayedConversationId(conversationId)
      setHydratedConversationId(snapshot ? conversationId : null)
      setRenderedEntryLimit(
        snapshot?.renderedEntryLimit ?? INITIAL_RENDERED_ENTRY_COUNT
      )
      setOlderMessagesCursor(snapshot?.olderMessagesCursor ?? null)
      setHasOlderMessages(snapshot?.hasOlderMessages ?? false)
      const scrollAnchor = snapshot?.scrollAnchor ?? null
      pendingScrollRestoreRef.current = scrollAnchor
      autoStickToBottomRef.current = scrollAnchor?.atBottom ?? true
      lastViewportScrollTopRef.current = scrollAnchor?.scrollTop ?? 0
      userScrollDirectionRef.current = null
      setShowScrollToBottom(scrollAnchor?.atBottom === false)
      setIsLoadingMessages(Boolean(conversationId && !snapshot))
    },
    [resetEarlierRead]
  )

  const selectConversationTarget = React.useCallback(
    (conversationId: string | null, replaceDraft?: boolean) => {
      setIsSubmittingInput(false)
      sendViewRef.current = { ...sendViewRef.current, generation: sendViewRef.current.generation + 1, conversation: conversationId }
      humanInputSubmissionGenerationRef.current += 1
      pendingInputRequestRef.current += 1
      pendingInputProjectionRef.current = null
      setPreInputQueue([])
      setPendingQueueAction("idle")
      setPendingQueueHoldReason(null)
      setBlockedPreInputErrorCode(null)
      setCanResumePreInputQueue(false)
      recoveryRequestIdRef.current += 1
      recoveryInFlightRef.current = false
      const currentId = currentConversationIdRef.current
      if (
        currentId &&
        displayedConversationIdRef.current === currentId &&
        entriesRef.current.length > 0
      ) {
        const pendingAnchor = pendingScrollRestoreRef.current
        const viewport = pendingAnchor ? null : scrollViewportRef.current
        const distanceToBottom = viewport
          ? viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight
          : 0
        const viewportRect = viewport?.getBoundingClientRect()
        const fold = (viewportRect?.top ?? 0) + (viewport ? Number.parseFloat(getComputedStyle(viewport).scrollPaddingTop) || 0 : 0)
        const anchorElement = viewport && viewportRect ? Array.from(
          viewport.querySelectorAll<HTMLElement>("[data-chat-entry-role]")
        ).find((row) => row.getBoundingClientRect().bottom > fold && row.getBoundingClientRect().top < viewportRect.bottom) : undefined
        const childAnchor = anchorElement && viewportRect ? Array.from(
          anchorElement.querySelectorAll<HTMLElement>("[data-web-node-row]")
        ).find((row) => row.getBoundingClientRect().bottom > fold && row.getBoundingClientRect().top < viewportRect.bottom) : undefined
        conversationWindowCacheRef.current.set(currentId, {
          entries: entriesRef.current,
          renderedEntryLimit,
          olderMessagesCursor,
          hasOlderMessages,
          scrollAnchor: pendingAnchor ?? {
            atBottom: !viewport || distanceToBottom < 48,
            scrollTop: viewport?.scrollTop ?? 0,
            rowKey: anchorElement?.dataset.chatRowKey,
            childAnchor: childAnchor?.dataset.chatRowKey && viewportRect ? {
              key: childAnchor.dataset.chatRowKey,
              top: childAnchor.getBoundingClientRect().top - viewportRect.top,
            } : undefined,
            rowTop:
              anchorElement && viewportRect
                ? anchorElement.getBoundingClientRect().top - viewportRect.top
                : undefined,
          },
        })
      }
      const cached = conversationId
        ? conversationWindowCacheRef.current.get(conversationId)
        : null
      applyConversationWindow(conversationId, cached)
      commitConversationSelection(
        currentConversationIdRef,
        selectConversation,
        conversationId,
        replaceDraft,
      )
    },
    [
      applyConversationWindow,
       hasOlderMessages,
      olderMessagesCursor,
      renderedEntryLimit,
      selectConversation,
    ]
  )

  React.useEffect(() => {
    const conversationId = currentConversationId
    const workspaceId = undefined
    const requestTargetKey = agentNodeManagementTargetKey(
      conversationId ?? "",
      workspaceId
    )
    const requestId = ++agentEvolutionRequestRef.current
    setAgentEvolution(null)
    if (!accessToken || !conversationId) {
      if (!accessToken) pendingAgentIterationHandoffsRef.current.clear()
      setAgentIterationRequestedState(false)
      setAgentIterationConversationId(conversationId)
      setIsAgentIterationResolved(false)
      setIsAgentIterationLoading(false)
      return
    }
    if (pendingAgentIterationHandoffsRef.current.has(requestTargetKey)) {
      setAgentIterationRequestedState(
        pendingAgentIterationHandoffsRef.current.get(requestTargetKey)?.requested ?? false
      )
      setAgentIterationConversationId(conversationId)
      setIsAgentIterationResolved(true)
      setIsAgentIterationLoading(true)
      return
    }
    setAgentIterationRequestedState(false)
    setAgentIterationConversationId(conversationId)
    setIsAgentIterationResolved(false)
    let cancelled = false
    setIsAgentIterationLoading(true)
    void getAgentEvolutionProjection(
      accessToken,
      conversationId,
      workspaceId
    )
      .then((projection) => {
        const currentTargetKey = agentNodeManagementTargetKey(
          currentConversationIdRef.current ?? "",
          agentEvolutionWorkspaceIdRef.current
        )
        if (
          cancelled ||
          requestId !== agentEvolutionRequestRef.current ||
          requestTargetKey !== currentTargetKey ||
          currentConversationIdRef.current !== projection.conversation_id
        ) return
        setAgentEvolution(projection)
        setAgentIterationRequestedState(projection.requested)
        setAgentIterationConversationId(projection.conversation_id)
        setIsAgentIterationResolved(true)
      })
      .catch((caught) => {
        if (cancelled || requestId !== agentEvolutionRequestRef.current) return
        setAgentEvolution(null)
        setAgentIterationRequestedState(false)
        setIsAgentIterationResolved(false)
        reportChatError(
          caught,
          i18n.t("chat.composer.iterationLoadFailed"),
          i18n.t("chat.composer.iterationLoadFailedTitle")
        )
      })
      .finally(() => {
        if (!cancelled && requestId === agentEvolutionRequestRef.current) {
          setIsAgentIterationLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [accessToken, currentConversationId, reportChatError])

  const refreshAgentEvolution = React.useCallback(async () => {
    const conversationId = currentConversationIdRef.current
    if (!accessToken || !conversationId) return
    const workspaceId = undefined
    const requestTargetKey = agentNodeManagementTargetKey(
      conversationId,
      workspaceId
    )
    const requestId = ++agentEvolutionRequestRef.current
    setIsAgentIterationLoading(true)
    try {
      const projection = await getAgentEvolutionProjection(
        accessToken,
        conversationId,
        workspaceId
      )
      const currentTargetKey = agentNodeManagementTargetKey(
        currentConversationIdRef.current ?? "",
        agentEvolutionWorkspaceIdRef.current
      )
      if (
        requestId !== agentEvolutionRequestRef.current ||
        requestTargetKey !== currentTargetKey ||
        currentConversationIdRef.current !== projection.conversation_id
      ) return
      pendingAgentIterationHandoffsRef.current.delete(requestTargetKey)
      setAgentEvolution(projection)
      setAgentIterationRequestedState(projection.requested)
      setAgentIterationConversationId(projection.conversation_id)
      setIsAgentIterationResolved(true)
    } finally {
      if (
        requestId === agentEvolutionRequestRef.current &&
        requestTargetKey === agentNodeManagementTargetKey(
          currentConversationIdRef.current ?? "",
          agentEvolutionWorkspaceIdRef.current
        )
      ) {
        setIsAgentIterationLoading(false)
      }
    }
  }, [accessToken])

  function reconcileAgentIterationHandoff(
    conversationId: string,
    workspaceId: string | undefined
  ) {
    const targetKey = agentNodeManagementTargetKey(conversationId, workspaceId)
    const handoff = pendingAgentIterationHandoffsRef.current.get(targetKey)
    if (!handoff || !accessToken) return

    void getAgentEvolutionProjection(accessToken, conversationId, workspaceId)
      .then((projection) => {
        if (pendingAgentIterationHandoffsRef.current.get(targetKey) !== handoff) {
          return
        }
        pendingAgentIterationHandoffsRef.current.delete(targetKey)
        if (
          targetKey !==
            agentNodeManagementTargetKey(
              currentConversationIdRef.current ?? "",
              agentEvolutionWorkspaceIdRef.current
            ) ||
          projection.conversation_id !== conversationId
        ) {
          return
        }
        agentEvolutionRequestRef.current += 1
        setAgentEvolution(projection)
        setAgentIterationRequestedState(projection.requested)
        setAgentIterationConversationId(projection.conversation_id)
        setIsAgentIterationResolved(true)
        setIsAgentIterationLoading(false)
      })
      .catch((caught) => {
        if (pendingAgentIterationHandoffsRef.current.get(targetKey) !== handoff) {
          return
        }
        pendingAgentIterationHandoffsRef.current.delete(targetKey)
        if (
          targetKey !==
          agentNodeManagementTargetKey(
            currentConversationIdRef.current ?? "",
            agentEvolutionWorkspaceIdRef.current
          )
        ) {
          return
        }
        agentEvolutionRequestRef.current += 1
        setIsAgentIterationResolved(false)
        setIsAgentIterationLoading(false)
        reportChatError(
          caught,
          i18n.t("chat.composer.iterationLoadFailed"),
          i18n.t("chat.composer.iterationLoadFailedTitle")
        )
      })
  }

  React.useEffect(
    () =>
      subscribeAgentEvolutionChanged((detail) => {
        const conversationId = currentConversationIdRef.current
        const workspaceId = agentEvolutionWorkspaceIdRef.current ?? null
        if (
          detail.conversationId !== conversationId ||
          detail.workspaceId !== workspaceId
        ) return
        void refreshAgentEvolution().catch((caught) => {
          reportChatError(
            caught,
            i18n.t("chat.composer.iterationLoadFailed"),
            i18n.t("chat.composer.iterationLoadFailedTitle")
          )
        })
      }),
    [refreshAgentEvolution, reportChatError]
  )

  function iterationRequest(conversationId: string | null) {
    if (!conversationId) return draftOptions.iterationRequested
    return agentIterationConversationId === conversationId && isAgentIterationResolved
      ? agentIterationRequested : undefined
  }

  async function handleAgentIterationChange(requested: boolean) {
    const conversationId = currentConversationIdRef.current
    if (currentConversationId !== conversationId) return
    if (!conversationId) {
      runDraft.update({ iterationRequested: requested })
      return
    }
    const workspaceId = undefined
    const requestTargetKey = agentNodeManagementTargetKey(
      conversationId ?? "",
      workspaceId
    )
    const requestId = ++agentEvolutionRequestRef.current
    setAgentIterationConversationId(conversationId)
    setAgentIterationRequestedState(requested)
    setIsAgentIterationResolved(true)
    if (!accessToken) return
    setIsAgentIterationLoading(true)
    try {
      const projection = await setAgentIterationRequested(accessToken, {
        conversation_id: conversationId,
        workspace_id: workspaceId,
        requested,
      })
      const currentTargetKey = agentNodeManagementTargetKey(
        currentConversationIdRef.current ?? "",
        agentEvolutionWorkspaceIdRef.current
      )
      if (
        requestId !== agentEvolutionRequestRef.current ||
        requestTargetKey !== currentTargetKey ||
        currentConversationIdRef.current !== projection.conversation_id
      ) return
      setAgentEvolution(projection)
      setAgentIterationRequestedState(projection.requested)
      setAgentIterationConversationId(projection.conversation_id)
      setIsAgentIterationResolved(true)
      publishAgentEvolutionChanged({
        conversationId: projection.conversation_id,
        workspaceId: projection.workspace_id ?? null,
      })
    } catch (caught) {
      if (
        requestId === agentEvolutionRequestRef.current &&
        requestTargetKey === agentNodeManagementTargetKey(
          currentConversationIdRef.current ?? "",
          agentEvolutionWorkspaceIdRef.current
        )
      ) {
        const hasLoadedProjection =
          agentEvolution?.conversation_id === conversationId &&
          (agentEvolution.workspace_id ?? null) === (workspaceId ?? null)
        setAgentIterationRequestedState(
          hasLoadedProjection
            ? agentEvolution.requested
            : false
        )
        setIsAgentIterationResolved(hasLoadedProjection)
      }
      reportChatError(
        caught,
        i18n.t("chat.composer.iterationUpdateFailed"),
        i18n.t("chat.composer.iterationUpdateFailedTitle")
      )
    } finally {
      if (
        requestId === agentEvolutionRequestRef.current &&
        requestTargetKey === agentNodeManagementTargetKey(
          currentConversationIdRef.current ?? "",
          agentEvolutionWorkspaceIdRef.current
        )
      ) {
        setIsAgentIterationLoading(false)
      }
    }
  }

  const refreshPendingInputsForConversation = React.useCallback(
    async (conversationId: string) => {
      if (!conversationId || !accessToken || currentConversationIdRef.current !== conversationId) {
        return
      }

      const requestId = ++pendingInputRequestRef.current
      const generation = humanInputSubmissionGenerationRef.current
      const messageIds = Array.from(new Set(entriesRef.current.flatMap(entry => {
        if (entry.role !== "user" || entry.inputProgress?.phase === "cancelled") return []
        if (!needsReportSource(entry) && entry.inputProgress?.phase === "accepted" && ["completed", "failed", "cancelled"].includes(entry.inputProgress.run_state ?? "")) return []
        const id = entry.inputProgress?.message_id ?? (entry.id.startsWith("message:") ? entry.id.slice(8) : undefined)
        return id ? [id] : []
      })))
      const batches = messageIds.length ? Array.from({length:Math.ceil(messageIds.length / 128)}, (_, index) => messageIds.slice(index * 128, (index + 1) * 128)) : [[]]
      const responses = await Promise.all(batches.map(ids => getPendingInputs(accessToken, conversationId, ids)))
      const res = responses.reduce((latest, response) =>
        (response.admission?.revision ?? -1) > (latest.admission?.revision ?? -1) ? response : latest
      )
      const progress = responses.flatMap(response => (response.input_progress ?? []).flatMap(value => {
        const item = parseInputProgress(value)
        return item?.conversation_id === conversationId ? [item] : []
      }))
      if (currentConversationIdRef.current !== conversationId || requestId !== pendingInputRequestRef.current || generation !== humanInputSubmissionGenerationRef.current) {
        return
      }
      const previousAdmission = runtimeStoreRef.current.get(conversationId).admission
      if (res.admission && previousAdmission && res.admission.revision < previousAdmission.revision) return
      runtimeStoreRef.current.dispatch(conversationId, { type: "admission-snapshot", admission: res.admission ?? null })
      const dbItems = res.pending_inputs.filter(isActionablePreInput)
      // Keep cancellation facts in this view's existing pending projection so a
      // history page already in flight cannot resurrect a removed message.
      // Selection changes discard the projection together with its request generation.
      const previous = pendingInputProjectionRef.current
      const cancelled = new Map<string, QueuedInputIdentity>(
        previous?.conversationId === conversationId
          ? previous.inputs.filter(item => item.cancelled).map(item => [item.messageId, item])
          : []
      )
      for (const fact of progress) {
        if (fact.phase === "cancelled") cancelled.set(fact.message_id, { messageId: fact.message_id, runId: fact.run_id ?? null, cancelled: true })
        if (fact.phase === "accepted") cancelled.delete(fact.message_id)
      }
      const inputs: QueuedInputIdentity[] = [...dbItems.map((item) => ({ messageId: item.message_id, runId: item.run_id, pendingId: item.id, inTimeline: item.queued_in_timeline === true })), ...cancelled.values()]
      pendingInputProjectionRef.current = { conversationId, inputs }
      setEntries((current) => reduceCurrentTimeline(current, { type: "pending-inputs", inputs, progress }))
      setPreInputQueue(
        dbItems.map((item) => ({
          id: `db-${item.id}`,
          messageId: item.message_id,
          inTimeline: item.queued_in_timeline === true,
          content: item.content,
          status: "queued" as const,
          holdReason: item.hold_reason ?? null,
        }))
      )
      setPendingQueueHoldReason(res.hold_reason ?? null)
      setBlockedPreInputErrorCode(res.blocked_by_error_code ?? null)
      setCanResumePreInputQueue(res.can_resume)
    },
    [accessToken, reduceCurrentTimeline]
  )

  React.useEffect(() => {
    const runtimeController = runtimeControllerRef.current
    return () => {
      pendingSubmissionRef.current = null
      runtimeController.disconnectAll()
      if (recoveryTimerRef.current != null) {
        window.clearTimeout(recoveryTimerRef.current)
      }
      // React Strict Mode replays effect setup/cleanup while preserving component
      // state. Permanently disposing this state-owned scheduler here would leave
      // the replayed mount unable to publish any subsequent SSE visual updates.
      assistantVisualScheduler.discardPending()
    }
  }, [assistantVisualScheduler])

  React.useEffect(() => {
    if (currentConversationIdRef.current !== currentConversationId) setIsSubmittingInput(false)
    currentConversationIdRef.current = currentConversationId
    humanInputSubmissionGenerationRef.current += 1
    recoveryRequestIdRef.current += 1
    recoveryInFlightRef.current = false
  }, [currentConversationId])

  React.useEffect(() => {
    capabilityExposureSelectionRef.current = capabilityExposureSelection
  }, [capabilityExposureSelection])

  React.useEffect(() => {
    capabilityExposurePolicyRef.current = capabilityExposurePolicy
  }, [capabilityExposurePolicy])

  const loadSandboxCatalog = React.useCallback(
    () => listSandboxWorkspaceEnvironments(accessToken ?? "", null), [accessToken]
  )
  const sandboxCatalog = useApiResource({
    enabled: Boolean(accessToken),
    cacheKey: ["chat-sandbox-environments", currentSessionId, accessToken],
    load: loadSandboxCatalog,
  })
  const sandboxOptions = React.useMemo(() =>
    sandboxEnvironmentChoices(sandboxCatalog.data).filter(option => option.availability !== "unavailable"),
    [sandboxCatalog.data])
  const selectedMachine = sandboxOptions.find(option => option.environmentId === selectedSandboxEnvironmentId)
  const machineAvailability = selectedMachine?.availability ?? (
    !selectedSandboxEnvironmentId ? null : sandboxCatalog.data || sandboxCatalog.error ? "unavailable" : "loading"
  )

  React.useEffect(() => {
    const requestId = ++capabilityCatalogRequestRef.current
    if (
      !accessToken ||
      (!catalogOpen && capabilityExposureSelection?.mode !== "custom" && imageDraft.items.length === 0)
    ) {
      setCapabilityCatalog([])
      setCapabilitySkills([])
      setCapabilityCatalogStatus("idle")
      return
    }
    setCapabilityCatalog([])
    setCapabilitySkills([])
    if (machineAvailability === "unavailable" || machineAvailability === "loading") {
      setCapabilityCatalogStatus(machineAvailability === "loading" ? "loading" : "error")
      return
    }
    setCapabilityCatalogStatus("loading")
    void listConversationCapabilityCatalog(
      accessToken,
      currentConversationId,
      selectedSandboxEnvironmentId || null,
      null,
      selectedModelProfileId || null
    )
      .then((response) => {
        if (
          capabilityCatalogRequestRef.current !== requestId ||
          currentConversationIdRef.current !== currentConversationId
        ) {
          return
        }
        setCapabilityCatalog(response.items)
        setCapabilitySkills(response.skills ?? [])
        setCapabilityCatalogStatus("ready")
      })
      .catch(() => {
        if (
          capabilityCatalogRequestRef.current !== requestId ||
          currentConversationIdRef.current !== currentConversationId
        ) {
          return
        }
        setCapabilityCatalog([])
        setCapabilityCatalogStatus("error")
      })
  }, [
    accessToken,
    capabilityExposureSelection?.mode,
    capabilityCatalogRevision,
    packageToolRevision,
    catalogOpen,
    imageDraft.items.length,
    currentConversationId,
    selectedSandboxEnvironmentId,
    machineAvailability,
    selectedModelProfileId,
  ])

  React.useLayoutEffect(() => {
    if (currentConversationId) return
    const saved = runDraft.snapshot().exposure
    capabilityExposurePolicyRequestRef.current++
    capabilityExposureDraftDirtyRef.current = Boolean(saved)
    capabilityExposureSelectionRef.current = saved ?? null
    setCapabilityExposureSelection(saved ?? null)
  }, [currentConversationId, runDraft])

  React.useEffect(() => {
    const requestId = ++capabilityExposurePolicyRequestRef.current
    if (currentConversationId) {
      setCapabilityExposureDraftStatus("idle")
      return
    }
    if (!accessToken) {
      capabilityExposureDraftDirtyRef.current = false
      capabilityExposureConfirmedRef.current = null
      capabilityExposureSelectionRef.current = null
      capabilityExposurePolicyRef.current = null
      setCapabilityExposureSelection(null)
      setCapabilityExposurePolicy(null)
      setCapabilityExposureDraftStatus("idle")
      return
    }

    setCapabilityExposureDraftStatus("loading")
    void getCapabilityExposureDraft(accessToken)
      .then((draft) => {
        if (
          requestId !== capabilityExposurePolicyRequestRef.current ||
          currentConversationIdRef.current !== null
        ) {
          return
        }
        capabilityExposureConfirmedRef.current = draft.selection
        capabilityExposureConfirmedRevisionRef.current = capabilityExposureSaveRevisionRef.current
        const policy = draft.capability_exposure_policy.policy
        const selection = reconcileCapabilityExposureDraftPolicy(
          capabilityExposureSelectionRef.current,
          capabilityExposureDraftDirtyRef.current,
          draft.selection,
          policy
        )
        capabilityExposureSelectionRef.current = selection
        capabilityExposurePolicyRef.current = policy
        setCapabilityExposureSelection(selection)
        setCapabilityExposurePolicy(policy)
        setCapabilityExposureDraftStatus("ready")
      })
      .catch((caught) => {
        if (
          requestId !== capabilityExposurePolicyRequestRef.current ||
          currentConversationIdRef.current !== null
        ) {
          return
        }
        reportChatError(
          caught,
          i18n.t("chat.composer.capabilityLoadFailed"),
          i18n.t("chat.composer.capabilityLoadFailedTitle")
        )
        setCapabilityExposureDraftStatus(
          capabilityExposurePolicyRef.current ? "ready" : "error"
        )
      })
  }, [
    accessToken,
    capabilityExposureDraftRevision,
    currentConversationId,
    runDraft,
    reportChatError,
  ])

  React.useEffect(() => {
    entriesRef.current = entries
  }, [entries])

  React.useEffect(() => {
    displayedConversationIdRef.current = displayedConversationId
  }, [displayedConversationId])

  React.useEffect(() => {
    hydratedConversationIdRef.current = hydratedConversationId
  }, [hydratedConversationId])

  React.useEffect(() => {
    if (typeof window === "undefined") {
      return
    }
    const cachedSelection = readCachedComposerRuntimeSelection(
      window.localStorage,
      currentConversationId
    )
    const saved = currentConversationId ? undefined : runDraft.snapshot()
    const isolated = !currentConversationId && presetDraft
    setModelSelection(saved?.model ?? (isolated ? { modelProfileId: "" } : cachedSelection))
    setConfiguredSandboxEnvironmentId(saved?.sandbox ?? (isolated ? "" : cachedSelection.sandboxEnvironmentId))
  }, [currentConversationId, currentSessionId, runDraft, presetDraft])

  const loadModelCatalog = React.useCallback(
    () => listModelProfiles(accessToken ?? ""), [accessToken]
  )
  const modelCatalog = useApiResource({
    enabled: Boolean(accessToken),
    cacheKey: ["chat-model-profiles", currentSessionId, accessToken],
    load: loadModelCatalog,
  })
  const modelProfiles = React.useMemo(() => modelCatalog.data?.profiles.filter((profile) => profile.usable !== false) ?? [], [modelCatalog.data])
  const isModelCatalogLoaded = modelCatalog.data !== null
  const isSandboxCatalogLoaded = sandboxCatalog.data !== null
  const isRefreshingSandboxOptions = sandboxCatalog.isLoading || sandboxCatalog.isRefreshing
  const refreshSandboxOptions = sandboxCatalog.reload

  // Publish exactly the request selection, including the draft directory override.
  React.useLayoutEffect(() => {
    if (!currentSessionId || (currentConversationId && hydratedConversationId !== currentConversationId)) return
    return conversationReturn?.selection.publish({
      session: currentSessionId, conversation: currentConversationId, draft: currentConversationId ? null : newDraftIdentity,
      readOnly: !currentConversationId && draftReadOnly,
      environment: selectedSandboxEnvironmentId || null, model: selectedModelProfileId || null,
      label: selectedMachine?.label,
    })
  }, [conversationReturn, currentSessionId, currentConversationId, hydratedConversationId,
    newDraftIdentity, selectedSandboxEnvironmentId, selectedModelProfileId, selectedMachine?.label, draftReadOnly])

  React.useEffect(() => {
    if (!accessToken) setModelSelection({ modelProfileId: "" })
  }, [accessToken])

  // 加载 DB 中的 pending 队列并同步到本地状态
  React.useEffect(() => {
    if (!currentConversationId || !accessToken) {
      setPreInputQueue([])
      setPendingQueueHoldReason(null)
      setBlockedPreInputErrorCode(null)
      setCanResumePreInputQueue(false)
      return
    }

    let cancelled = false
    refreshPendingInputsForConversation(currentConversationId)
      .then(() => {
        if (cancelled) return
      })
      .catch(() => {
        // 静默失败，使用本地队列
      })

    return () => {
      cancelled = true
    }
  }, [
    accessToken,
    currentConversationId,
    refreshPendingInputsForConversation,
  ])

  React.useEffect(() => {
    streamStatusRef.current = streamStatus
  }, [streamStatus])

  const hasUnfinishedConversation = projectedConversations.some(
    (conversation) => ["active", "awaiting_human", "suspended"].includes(getConversationRunLifecycle(conversation)) ||
      hasUnsettledConversationInput(conversation.admission) ||
      Boolean(conversation.subagent_activity?.running || conversation.subagent_activity?.queued || conversation.subagent_activity?.attention)
  )
  const isPageActive = usePageActive()
  const readStatisticsRun = React.useCallback((id: string) => runtimeStoreRef.current.get(id).currentRun, [])
  const observeStatisticsRun = React.useCallback((id: string, run: ConversationRunSummary) => {
    runtimeStoreRef.current.dispatch(id, { type: "run-snapshot", run })
  }, [])
  const { statistics, acceptStatistics, requestStatistics } = useConversationStatistics({
    accessToken, session: currentSessionId, conversation: currentConversationId, view: sendViewRef,
    enabled: visible && isPageActive, measurementSeq: selectedRuntime?.measurementSeq ?? 0,
    currentRun: selectedRuntime?.currentRun ?? null, readRun: readStatisticsRun, observeRun: observeStatisticsRun,
  })
  const { modelAttempts, acceptRetryEvents, retryPage } = useModelRetries(
    currentSessionId, currentConversationId, accessToken, statistics?.recent_model_attempts, selectedRuntime?.currentRun ?? null
  )

  React.useEffect(() => {
    if (!accessToken || !isPageActive || !selectedSandboxEnvironmentId) return
    const timer = window.setInterval(() => { void refreshSandboxOptions() }, 15_000)
    return () => window.clearInterval(timer)
  }, [accessToken, isPageActive, selectedSandboxEnvironmentId, refreshSandboxOptions])


  React.useEffect(() => {
    if (
      !accessToken ||
      !isPageActive ||
      (!hasUnfinishedConversation && !isSubmittingInput && !currentConversationId)
    ) {
      return
    }

    const refreshBackgroundRuns = async () => {
      if (backgroundRefreshInFlightRef.current) {
        return
      }
      backgroundRefreshInFlightRef.current = true
      try {
        await refreshConversations()
        if (currentConversationId && currentConversationIdRef.current === currentConversationId) await syncConversationIfBehind(currentConversationId)
      } catch {
        // 当前会话的流恢复负责展示错误；后台列表轮询保持静默并等待下次重试。
      } finally {
        backgroundRefreshInFlightRef.current = false
      }
    }

    void refreshBackgroundRuns()
    const intervalId = window.setInterval(() => {
      void refreshBackgroundRuns()
    }, BACKGROUND_CONVERSATION_REFRESH_INTERVAL_MS)
    return () => window.clearInterval(intervalId)
  }, [
    accessToken,
    currentConversationId,
    hasUnfinishedConversation,
    isSubmittingInput,
    isPageActive,
    refreshConversations,
  ])

  const updateStreamStatus = React.useCallback((next: StreamStatus) => {
    streamStatusRef.current = next
    setStreamStatus(next)
  }, [])

  const selectedConversation = React.useMemo(() => {
    return projectedConversations.find(item => item.id === currentConversationId) ?? null
  }, [projectedConversations, currentConversationId])
  const workingDirectoryId = currentConversationId ? selectedConversation?.working_directory_id : activeDraft?.directoryId
  const workingDirectory = workingDirectories.find(directory => directory.id === workingDirectoryId)
  const missingDirectory = Boolean(workingDirectoryId && !workingDirectory && !activeDraft?.locked && !currentSubagent)
  React.useEffect(() => {
    if (!accessToken || selectedConversation?.last_message_at) return
    let cancelled = false
    const revision = runtimePreferenceRevisionRef.current
    const conversationId = currentConversationId
    const defaultsRequest = conversationId ? getConversationPreferences(accessToken, currentSessionId ?? undefined) : reloadDraftPreferences()
    void defaultsRequest.then(preferences => {
      if (!preferences) return
      const defaults = preferences.defaults_json
      if (cancelled || currentConversationIdRef.current !== conversationId || runtimePreferenceRevisionRef.current !== revision) return
      const saved = conversationId ? undefined : runDraft.snapshot()
      const defaultModel = defaults.model_profile_id
      if (defaultModel && !saved?.model) {
        setModelSelection(current => current.modelProfileId === defaultModel
          ? current
          : { modelProfileId: defaultModel })
      }
      if (saved?.sandbox === undefined && Object.hasOwn(defaults, "sandbox")) {
        setConfiguredSandboxEnvironmentId(defaults.sandbox?.environment_id ?? "")
      }
      if (defaults.capability_exposure && !capabilityExposureDraftDirtyRef.current) setCapabilityExposureSelection(defaults.capability_exposure)
    }).catch(() => { /* Existing catalog and explicit choices remain usable. */ })
    return () => { cancelled = true }
  }, [accessToken, currentSessionId, currentConversationId, selectedConversation?.last_message_at, runDraft, reloadDraftPreferences])

  const selectedLiveRun = React.useMemo(
    () => getLiveConversationRun(selectedConversation),
    [selectedConversation]
  )
  const selectedPendingUserInput = React.useMemo(
    () =>
      selectedConversation?.current_run?.status === "awaiting_human" ? userInputNeedFromRaw(selectedConversation.current_run.pending_need, {
        runId: selectedConversation?.current_run?.id ?? null,
        sessionKey: null,
      }) : null,
    [selectedConversation]
  )
  const selectedPendingApproval = React.useMemo(() =>
    selectedConversation?.current_run?.status === "awaiting_human" ? approvalNeedFromRaw(selectedConversation.current_run.pending_need, {
      runId: selectedConversation.current_run.id, sessionKey: null,
    }) : null, [selectedConversation])

  const activePlan = selectedPendingApproval?.planReview?.id
  const openedPlan = React.useRef<string | null>(null)
  React.useEffect(() => {
    if (!visible || !dock || !currentSessionId || !currentConversationId || !activePlan) return
    const identity = JSON.stringify([currentSessionId, currentConversationId, activePlan])
    if (openedPlan.current === identity) return
    const frame = requestAnimationFrame(() => {
      if (dock.openResource({ kind: "plan", conversation: currentConversationId, review: activePlan }, { focus: false })) {
        openedPlan.current = identity
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [activePlan, currentConversationId, currentSessionId, dock, visible])

  const auxiliaryVisionAvailable = capabilityCatalogStatus === "ready" && canAnalyzeImageInput(capabilityCatalog, capabilityExposureSelection)
  const modelDisplayNames = React.useMemo(
    () =>
      Object.fromEntries(
        modelProfiles.map((profile) => [
          profile.id,
          modelChoiceLabel(profile),
        ])
      ),
    [modelProfiles]
  )
  const sandboxDisplayNames = React.useMemo(
    () =>
      Object.fromEntries(
        sandboxOptions.map((environment) => [
          environment.environmentId,
          environment.label || environment.environmentId,
        ])
      ),
    [sandboxOptions]
  )

  const isSending = Boolean(selectedLiveRun)
  const canStop = isSending || hasUnsettledConversationInput(selectedRuntime?.admission)
  const conversationIdle = Boolean(accessToken && currentConversationId && hydratedConversationId === currentConversationId &&
    selectedConversation?.status !== "archived" && !canStop && !isSubmittingInput && !compactingConversation &&
    !["running", "awaiting_human", "suspended"].includes(selectedRuntime?.lifecycle ?? "idle"))
  const canManuallyCompact = conversationIdle
  // Admission and transport activity never imply that the Agent is executing.
  const isAwaitingVisibleResponse = selectedRuntime?.lifecycle === "running"
  const selectedConversationTitle =
    selectedConversation?.title || i18n.t("chat.header.newChat")
  const chatExport = useConversationExport({ accessToken, session: currentSessionId, conversation: currentConversationId,
    selectionVersion: imageReferenceSelectionVersion, title: selectedConversationTitle })
  const [feedbackTarget, setFeedbackTarget] = React.useState<{ conversation: string; session: string; version: number; sequence: number; helpful?: boolean }>()
  const activeFeedback = feedbackTarget?.conversation === currentConversationId && feedbackTarget?.session === currentSessionId
    && feedbackTarget?.version === imageReferenceSelectionVersion ? feedbackTarget : undefined
  const openFeedback = React.useCallback((sequence: number, helpful?: boolean) => {
    if (currentConversationId && currentSessionId && displayedConversationId === currentConversationId) {
      setFeedbackTarget({ conversation: currentConversationId, session: currentSessionId, version: imageReferenceSelectionVersion, sequence, helpful })
    }
  }, [currentConversationId, currentSessionId, displayedConversationId, imageReferenceSelectionVersion])
  const headerConversations = React.useMemo(
    () =>
      projectedConversations.filter(conversation => !conversation.subagent_parent_id).map((conversation) => ({
        id: conversation.id,
        title: conversation.title || i18n.t("chat.gateway.unnamed"),
        updatedAt: conversation.updated_at ?? conversation.last_message_at ?? null,
        runtimeStatus: getConversationRuntimeStatus(conversation),
        subagentActivity: conversation.subagent_activity,
        pinned: conversation.sidebar_pinned === true,
        archived: conversation.status === "archived",
        workingDirectoryId: conversation.working_directory_id,
        hasHistory: !!conversation.last_message_at,
        runId: conversation.current_run?.id,
        runStatus: conversation.current_run?.status,
        epoch: conversation.current_run?.execution_epoch,
        pendingNeed: conversation.current_run?.pending_need?.action === "plan_review" ? "plan_review" : conversation.current_run?.pending_need?.kind,
      })),
    [projectedConversations]
  )
  React.useEffect(() => {
    if (
      !selectedPendingUserInput ||
      hydratedConversationId !== currentConversationId
    ) {
      return
    }

    setEntries((current) =>
      reconcilePendingUserInput(current, selectedPendingUserInput)
    )
  }, [
    currentConversationId,
    hydratedConversationId,
    selectedPendingUserInput,
  ])
  React.useEffect(() => {
    if (selectedPendingApproval && hydratedConversationId === currentConversationId) {
      setEntries(current => reconcilePendingApproval(current, selectedPendingApproval))
    }
  }, [selectedPendingApproval, hydratedConversationId, currentConversationId])
  const conversationEntries = React.useMemo(
    () =>
      displayedConversationId === currentConversationId
        ? projectPluginApproval(projectAcceptedRunStatus(entries, selectedRuntime?.currentRun), selectedPendingApproval,
          selectedConversation?.current_run?.pending_need, currentUser?.email || currentUser?.id)
        : [],
    [currentConversationId, displayedConversationId, entries, selectedRuntime?.currentRun, selectedPendingApproval,
      selectedConversation?.current_run?.pending_need, currentUser]
  )
  const activePlanApproval = selectedPendingApproval?.planReview ? conversationEntries.find(
    entry => entry.role === "approval" && entry.id === selectedPendingApproval.id
  ) ?? selectedPendingApproval : null
  const planUnderReview = activePlanApproval?.role === "approval" ? activePlanApproval : null
  const visibleEntries = React.useMemo(
    () =>
      conversationEntries.filter((entry) => {
        if (entry.role === "assistant") {
          return hasAssistantEntryContent(entry)
        }

        if (entry.role === "approval") {
          return Boolean(entry.needId || entry.approvalId)
        }

        if (entry.role === "system" && (entry.planReview || entry.contextRecord || entry.contextRecordPage?.cursor)) return true
        return Boolean(entry.content.trim() || (entry.role === "user" &&
          (entry.images?.length || entry.inputProgress?.phase === "accepted" || isAgentReportInput(entry))))
      }),
    [conversationEntries]
  )
  const historicalInput = React.useMemo(() => {
    for (let index = visibleEntries.length - 1; index >= 0; index--) {
      const entry = visibleEntries[index]
      if (entry.role === "user" && (entry.timelineSeq ?? 0) > 0 && !entry.humanInputResponse &&
          !entry.inputMode && !isAgentReportInput(entry) && entry.content.trim() &&
          (!entry.inputProgress || entry.inputProgress.phase === "accepted")) {
        return recallQuotedInput(splitChatInput(entry.content, i18n.t("chat.composer.skillReference")).text)
      }
    }
  }, [visibleEntries])
  const visibleInputIds = React.useMemo(
    () => new Set(visibleEntries.flatMap(entry => entry.role === "user" ? [entry.id] : [])),
    [visibleEntries]
  )
  const unresolvedReportSources = React.useMemo(() => conversationEntries.filter(needsReportSource).map(entry => entry.id).join(","), [conversationEntries])
  React.useEffect(() => {
    if (currentConversationId && unresolvedReportSources) {
      const generation = sendViewRef.current.generation
      void refreshPendingInputsForConversation(currentConversationId).catch(error => {
        if (sendViewRef.current.generation === generation && currentConversationIdRef.current === currentConversationId) {
          reportChatError(error, i18n.t("chat.gateway.loadFailed"), i18n.t("chat.gateway.loadHistoryFailed"))
        }
      })
    }
  }, [currentConversationId, unresolvedReportSources, refreshPendingInputsForConversation, reportChatError])
  // Keep the existing queue row until its canonical bubble actually takes over.
  const displayedPreInputQueue = React.useMemo(
    () => preInputQueue.map(item => item.inTimeline && !visibleInputIds.has(`message:${item.messageId}`)
      ? {...item,inTimeline:false} : item),
    [preInputQueue, visibleInputIds]
  )
  const missingTimelineInputs = preInputQueue.filter(item => item.inTimeline && !visibleInputIds.has(`message:${item.messageId}`)).map(item => item.messageId)
  const pendingTimelineReadKey = currentConversationId && missingTimelineInputs.length
    ? JSON.stringify([currentConversationId, currentSessionId, sendViewRef.current.generation, selectedRuntime?.admission?.revision, missingTimelineInputs])
    : null
  const pendingTimelineReadRef = React.useRef<string | null>(null)
  const { turns: displayTurns, interactingRows } = useAgentReportTurns(visibleEntries, scrollViewportRef)
  const renderedEntries = React.useMemo(
    () => chatWindowEntries(displayTurns, renderedEntryLimit, interactingRows),
    [renderedEntryLimit, displayTurns, interactingRows]
  )
  const unrepresentedAttempts = React.useMemo(
    () => unrepresentedModelAttempts(renderedEntries, modelAttempts), [renderedEntries, modelAttempts]
  )
  const currentRunId = selectedRuntime?.currentRun?.id ?? null
  // The install call can be folded into the approval continuation. A terminal
  // run invalidates the shared catalog once; it is not evidence of installation.
  const deliveredRun = currentRunId && selectedRuntime?.lifecycle === "completed" &&
    conversationEntries.some(row => row.role === "approval" && row.status === "approved" && row.packageTarget && row.runId === currentRunId)
    ? currentRunId : null
  React.useEffect(() => { if (deliveredRun) void reloadPackages?.() }, [deliveredRun, reloadPackages])
  const currentPlanTool = React.useMemo(() => latestPlanTool(conversationEntries, currentRunId), [conversationEntries, currentRunId])
  const renderedEntryCount = renderedEntries.length
  const hasHiddenLoadedEntries = renderedEntries.length < displayTurns.length
  const hasOlderEntries = hasHiddenLoadedEntries || hasOlderMessages

  const scrollToBottom = React.useCallback((behavior: ScrollBehavior = "smooth") => {
    const viewport = scrollViewportRef.current
    if (!viewport) {
      return
    }

    const top = Math.max(0, viewport.scrollHeight - viewport.clientHeight)
    if (Math.abs(viewport.scrollTop - top) <= 1) return
    viewport.scrollTo({
      top,
      behavior,
    })
  }, [])

  const handleViewportScroll = React.useCallback(() => {
    const viewport = scrollViewportRef.current
    if (!viewport) {
      return
    }

    const distanceToBottom =
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight
    const isNearBottom = distanceToBottom < 48
    const movedDown = viewport.scrollTop > lastViewportScrollTopRef.current + 1
    let shouldStickToBottom = autoStickToBottomRef.current

    // Virtual row measurements and viewport resizes can also move scrollTop up.
    // Only actual input intent suspends following; a layout correction cannot.
    if (!shouldStickToBottom && isNearBottom && movedDown && userScrollDirectionRef.current === "down") {
      shouldStickToBottom = true
    }

    lastViewportScrollTopRef.current = viewport.scrollTop
    autoStickToBottomRef.current = shouldStickToBottom
    setShowScrollToBottom(!shouldStickToBottom)
    // A late measurement or native momentum event can land after Latest's
    // scroll write, without changing content size. Keep the same owner at tail.
    if (shouldStickToBottom) scrollToBottom("auto")
    return shouldStickToBottom
  }, [scrollToBottom])

  const handleViewportScrollIntent = React.useCallback((direction: "up" | "down") => {
    userScrollDirectionRef.current = direction
    if (direction === "up") {
      autoStickToBottomRef.current = false
      setShowScrollToBottom(true)
    }
  }, [])

  const returnToChatRow = React.useCallback((key: string, revealProcess = false) => {
    if (!currentConversationId || currentConversationIdRef.current !== currentConversationId) return
    pendingScrollRestoreRef.current = null
    const viewport = scrollViewportRef.current
    // A folded target can become scrollable only after the jump opens it.
    if (revealProcess || (viewport && viewport.scrollHeight > viewport.clientHeight)) handleViewportScrollIntent("up")
    if (readingDialogue) {
      rowWindowRef.current?.restoreAnchor(key, 0)
    } else {
      pendingJump.current = { conversation: currentConversationId, key, selection: getConversationSelectionIdentity() }
      openDialogue()
    }
  }, [currentConversationId, getConversationSelectionIdentity, handleViewportScrollIntent, openDialogue, readingDialogue])

  React.useLayoutEffect(() => {
    const viewport = scrollViewportRef.current
    if (!viewport || !readingDialogue || !visible) {
      return
    }

    const restore = pendingScrollRestoreRef.current
    if (restore) {
      pendingScrollRestoreRef.current = null
      autoStickToBottomRef.current = restore.atBottom
      userScrollDirectionRef.current = null
      if (restore.atBottom) scrollToBottom("auto")
      else {
        viewport.scrollTop = restore.scrollTop
        if (restore.rowKey && restore.rowTop !== undefined) {
          rowWindowRef.current?.restoreAnchor(restore.rowKey, restore.rowTop, restore.childAnchor)
        }
      }
      lastViewportScrollTopRef.current = viewport.scrollTop
      setShowScrollToBottom(!restore.atBottom)
      return
    }
    if (!autoStickToBottomRef.current) return

    scrollToBottom("auto")
  }, [currentConversationId, renderedEntryCount, scrollToBottom, streamStatus, readingDialogue, visible])

  React.useLayoutEffect(() => {
    const metrics = pendingOlderLoadMetricsRef.current
    const viewport = scrollViewportRef.current
    if (!metrics || isLoadingOlderEntries) {
      return
    }

    pendingOlderLoadMetricsRef.current = null
    // Wheel prefetch keeps the window's prepend anchor. A button click is
    // navigation, unless the reader moved on while the request was pending.
    if (metrics.reveal && viewport && readingDialogue && !userScrollDirectionRef.current && !autoStickToBottomRef.current) {
      rowWindowRef.current?.restoreAnchor(metrics.reveal, 12)
    }
  }, [renderedEntryCount, entries, isLoadingOlderEntries, readingDialogue])

  const clearRecoveryTimer = React.useCallback(() => {
    if (recoveryTimerRef.current != null) {
      window.clearTimeout(recoveryTimerRef.current)
      recoveryTimerRef.current = null
    }
  }, [])

  const setConversationLastSeq = React.useCallback(
    (conversationId: string, seq: number | null | undefined) => {
      if (!conversationId || typeof seq !== "number" || !Number.isFinite(seq)) {
        return
      }

      const normalized = Math.max(0, Math.floor(seq))
      const current = conversationSeqRef.current.get(conversationId) ?? 0
      if (normalized > current) {
        conversationSeqRef.current.set(conversationId, normalized)
      } else if (!conversationSeqRef.current.has(conversationId)) {
        conversationSeqRef.current.set(conversationId, current)
      }
    },
    []
  )

  const loadOlderContextRecords = React.useCallback(async (entry: SystemEntry) => {
    const cursor = entry.contextRecordPage?.cursor
    const conversation = currentConversationId
    if (!cursor || !conversation || !accessToken || displayedConversationIdRef.current !== conversation) return
    const view = sendViewRef.current
    const ownsNavigation = captureConversationNavigation()
    const ownsView = () => ownsNavigation() && currentConversationIdRef.current === conversation &&
      sendViewRef.current.generation === view.generation && sendViewRef.current.session === view.session
    try {
      const page = await getContextRecords(accessToken, conversation, cursor)
      if (!ownsView()) return
      const records = page.records.flatMap(record => {
        const candidate = record.conversation_id === conversation ? contextRecordEntry(record) : null
        return candidate ? [candidate] : []
      })
      setEntries(current => ownsView() ? reduceCurrentTimeline(current, {
        type: "context-page", id: entry.id, cursor, next: page.next, entries: records,
      }) : current)
      setRenderedEntryLimit(current => ownsView() ? current + records.length : current)
    } catch (error) {
      if (ownsView()) reportChatError(error, i18n.t("chat.gateway.loadFailed"), i18n.t("chat.gateway.loadHistoryFailed"))
    }
  }, [accessToken, currentConversationId, reduceCurrentTimeline, reportChatError])

  const loadOlderConversationMessagesPage = React.useCallback((seekEarlierTurn = false) => {
    if (
      !hasOlderEntries ||
      pendingOlderLoadMetricsRef.current ||
      earlierReadRef.current
    ) {
      return false
    }

    const view = {conversationId:currentConversationId,generation:sendViewRef.current.generation,session:sendViewRef.current.session}
    const ownsView = () => currentConversationIdRef.current === view.conversationId &&
      sendViewRef.current.generation === view.generation && sendViewRef.current.session === view.session
    const viewport = scrollViewportRef.current
    const navigation: { reveal?: string } = {}
    pendingOlderLoadMetricsRef.current = navigation
    setOlderReadCount(0)
    setIsLoadingOlderEntries(true)
    setOlderMessagesError(null)
    autoStickToBottomRef.current = false
    userScrollDirectionRef.current = null
    setShowScrollToBottom(true)

    if (hasHiddenLoadedEntries) {
      const previous = seekEarlierTurn && rowWindowRef.current?.rows
      const extend = () => setRenderedEntryLimit(limit => Math.min(limit + RENDERED_ENTRY_INCREMENT, displayTurns.length))
      if (previous) {
        flushSync(extend)
        navigation.reveal = precedingRow(rowWindowRef.current?.rows ?? [], previous)
      } else extend()
      setIsLoadingOlderEntries(false)
      return true
    }

    if (!accessToken || !currentConversationId || !olderMessagesCursor) {
      pendingOlderLoadMetricsRef.current = null
      setIsLoadingOlderEntries(false)
      return false
    }

    const controller = new AbortController()
    earlierReadRef.current = controller
    const current = () => ownsView() && earlierReadRef.current === controller && !controller.signal.aborted
    return readEarlierMessages({
      before: olderMessagesCursor,
      snapshot: seekEarlierTurn ? () => ({
        rows: rowWindowRef.current?.rows ?? [], folded: foldedRows(viewport),
      }) : undefined,
      reveal: key => { navigation.reveal = key },
      current,
      read: before => getConversationMessages(accessToken, currentConversationId, {
        limit: CONVERSATION_MESSAGES_PAGE_LIMIT, before, signal: controller.signal,
      }),
      accept: (response, olderEntries, next) => {
        notifyWorkspaceOutputMessages(response.messages, observedWorkspaceChanges)
        const prepend = () => {
          acceptRetryEvents(currentConversationId, response.model_retry_events, response.model_retry_cursor)
          setEntries(entries => ownsView() ? reduceCurrentTimeline(entries, {
            type: "prepend-history", entries: olderEntries,
          }) : entries)
          setRenderedEntryLimit(limit => limit + olderEntries.length)
          setOlderMessagesCursor(next)
          setHasOlderMessages(!!next)
          setOlderMessagesError(null)
          setOlderReadCount(0)
        }
        // Only an explicit click needs the committed list to decide whether
        // this page revealed a row. Wheel prefetch stays batched.
        if (seekEarlierTurn) flushSync(prepend)
        else prepend()
      },
      progress: setOlderReadCount,
    })
      .catch((loadError) => {
        if (!current()) return false
        setOlderReadCount(0)
        pendingOlderLoadMetricsRef.current = null
        setOlderMessagesError(
          reportChatError(
            loadError,
            i18n.t("chat.gateway.loadFailed"),
            i18n.t("chat.gateway.loadHistoryFailed"),
            {
            toast: false,
              format: (message) =>
                i18n.t("chat.gateway.loadFailedWithMessage", { message }),
            }
          )
        )
        return false
      })
      .finally(() => {
        if (earlierReadRef.current !== controller) return
        earlierReadRef.current = null
        if (!ownsView() || controller.signal.aborted) {
          pendingOlderLoadMetricsRef.current = null
          setOlderReadCount(0)
        }
        setIsLoadingOlderEntries(false)
      })
  }, [
    accessToken,
    currentConversationId,
    hasHiddenLoadedEntries,
    hasOlderEntries,
    olderMessagesCursor,
    acceptRetryEvents,
    observedWorkspaceChanges,
    reportChatError,
    displayTurns.length,
    reduceCurrentTimeline,
  ])

  const primeConversationCursor = React.useCallback(
    async (conversationId: string) => {
      if (!accessToken || !conversationId) {
        return
      }

      if (conversationSeqRef.current.has(conversationId)) {
        return
      }

      const response = await getConversationEvents(
        accessToken,
        conversationId,
        {
          afterSeq: Number.MAX_SAFE_INTEGER,
          max: 1,
        }
      )

      setConversationLastSeq(conversationId, response.next_seq ?? 0)
    },
    [accessToken, setConversationLastSeq]
  )

  const [latestPageLoader] = React.useState(() => new ConversationPageLoader<[
    Awaited<ReturnType<typeof getConversationMessages>>,
    Awaited<ReturnType<typeof getConversation>> | null,
    { revision: number; viewGeneration: number; savesPending: boolean; terminalAtRequest: string | null; retryStatistics: boolean },
  ]>())

  const syncLatestConversationMessagesPage = React.useCallback(
    async (
      conversationId: string,
      handoff?: CanonicalAssistantHandoff | null,
      freshness: "fresh" | "coalesce" = "fresh"
    ) => {
      if (!accessToken) {
        resetEarlierRead()
        setEntries([])
        setOlderMessagesCursor(null)
        setHasOlderMessages(false)
        setOlderMessagesError(null)
        setHydratedConversationId(null)
        return false
      }

      const projectsCurrentConversation =
        currentConversationIdRef.current === conversationId
      const projectionRequestId = projectsCurrentConversation
        ? ++messageProjectionRequestRef.current
        : null
      if (projectionRequestId != null) {
        setIsLoadingMessages(true)
      }

      const { session, generation: viewGeneration } = sendViewRef.current
      const failureKey = JSON.stringify([session, conversationId, viewGeneration])
      try {
        const overview = !handoff && (hydratedConversationIdRef.current !== conversationId || !entriesRef.current.length)
        const [response, conversationDetail, exposureSnapshot] = await latestPageLoader.load(
          JSON.stringify([accessToken, conversationId, viewGeneration, overview]),
          async () => {
            // Tag the actual shared read, including delayed freshness barriers.
            // A caller joining an older flight must inherit that flight's fence.
            const exposureSnapshot = {
              terminalAtRequest: terminalRunKey(conversationId, runtimeStoreRef.current.getRunProjection().getRun(conversationId)),
              revision: capabilityExposureSaveRevisionRef.current,
              viewGeneration,
              savesPending: Boolean(capabilityExposurePendingSavesRef.current.get(viewGeneration)),
              retryStatistics: false,
            }
            const [messages, detail] = await Promise.all([
              getConversationMessages(accessToken, conversationId, {
                view: overview ? "turns" : undefined,
                limit: CONVERSATION_MESSAGES_PAGE_LIMIT,
              }),
              getConversation(accessToken, conversationId, { includeStatistics: true }).catch(error => {
                const { kind, recoverable } = normalizeAppError(error)
                exposureSnapshot.retryStatistics = recoverable === true
                const current = sendViewRef.current
                if ((kind === "forbidden" || kind === "not_found") && current.session === session &&
                  current.generation === viewGeneration && current.conversation === conversationId) {
                  window.dispatchEvent(new CustomEvent("ineffable:conversation-denied", { detail: { session, conversation: conversationId } }))
                }
                return null
              }),
            ])
            return [messages, detail, exposureSnapshot]
          },
          Boolean(handoff) || freshness === "fresh"
        )
        if (sendViewRef.current.session !== session) return false
        notifyWorkspaceOutputMessages(response.messages, observedWorkspaceChanges)
        const latestEntries = mapConversationMessagesToEntries(response.messages, response.context_records, response.context_record_cursor).map((entry) =>
          entry.role === "assistant" ? { ...entry, eventCoverage: response.next_seq ?? 0 } : entry
        )
        const latestRuntimeSelection =
          findLatestConversationRuntimeSelection(response.messages, response.latest_input_runtime_preference)
        const handoffConfirmed = handoff
          ? hasCanonicalAssistantHandoff(latestEntries, handoff)
          : true
        if (
          !shouldApplyConversationProjection({
            conversationId,
            selectedConversationId: currentConversationIdRef.current,
            requestId: projectionRequestId,
            latestRequestId: messageProjectionRequestRef.current,
          })
        ) {
          return handoffConfirmed
        }
        historyFailureNotifiedRef.current = null
        acceptRetryEvents(conversationId, response.model_retry_events, response.model_retry_cursor)
        const hydratedCapabilityExposure =
          conversationDetail?.capability_exposure_selection ?? null
        // A history refresh must not replace a newer optimistic draft.
        if (conversationDetail && !exposureSnapshot.savesPending &&
          sendViewRef.current.generation === exposureSnapshot.viewGeneration &&
          capabilityExposureSaveRevisionRef.current === exposureSnapshot.revision &&
          !capabilityExposurePendingSavesRef.current.get(exposureSnapshot.viewGeneration)) {
          capabilityExposureConfirmedRef.current = hydratedCapabilityExposure
          capabilityExposureConfirmedRevisionRef.current = exposureSnapshot.revision
          capabilityExposureSelectionRef.current = hydratedCapabilityExposure
          setCapabilityExposureSelection(hydratedCapabilityExposure)
        }
        if (conversationDetail) {
          setCapabilityExposurePolicy(conversationDetail.capability_exposure_policy?.policy ?? null)
        }
        if (latestRuntimeSelection) {
          const storage = typeof window !== "undefined" ? window.localStorage : null
          if (!storage || reconcileCanonicalComposerRuntimeSelection(storage, conversationId, latestRuntimeSelection)) {
            setModelSelection(storage ? readCachedComposerRuntimeSelection(storage, conversationId) : latestRuntimeSelection)
            if (latestRuntimeSelection.sandboxEnvironmentId != null) {
              setConfiguredSandboxEnvironmentId(
                latestRuntimeSelection.sandboxEnvironmentId
              )
            }
          }
        }
        const shouldReplaceTranscript =
          (hydratedConversationIdRef.current !== conversationId ||
            entriesRef.current.length === 0) &&
          !(handoff && !handoffConfirmed && entriesRef.current.length > 0)
        if (shouldReplaceTranscript) {
          resetEarlierRead()
          // Replacing the projection also replaces its coverage. A previously
          // observed transport cursor must not skip content absent from this page.
          conversationSeqRef.current.set(conversationId, response.next_seq ?? 0)
          runtimeStoreRef.current.dispatch(conversationId, { type: "reset-coverage" })
        }
        if (conversationDetail) runtimeStoreRef.current.dispatch(conversationId, {
          type: "run-snapshot", run: conversationDetail.current_run ?? null, admission: conversationDetail.admission,
        })
        const data = conversationDetail?.id === conversationId ? conversationDetail.statistics : null
        const appliedStatistics = acceptStatistics({ session, conversation: conversationId, generation: viewGeneration }, data)
        // A restored message page can already cover the last measurement event.
        const seq = response.next_seq ?? 0
        if (exposureSnapshot.retryStatistics || (data?.as_of_seq != null && (!appliedStatistics || data.as_of_seq < seq))) {
          requestStatistics(seq)
        }
        const activity = response.run_activities?.find(item => item.run_id === conversationDetail?.current_run?.id)
        if (activity && conversationDetail && getConversationRunLifecycle(conversationDetail) === "active") runtimeStoreRef.current.dispatch(conversationId, {
          type: "activity-snapshot", runId: activity.run_id, executionEpoch: activity.execution_epoch,
          seq: activity.seq, activityVersion: activity.activity_seq, compacting: activity.compacting,
        })
        setEntries((current) => {
          if (shouldReplaceTranscript) {
            return reduceCurrentTimeline(current, {
              type: "hydrate",
              entries: latestEntries,
            })
          }

          return reduceCurrentTimeline(current, {
            type: "canonical-patch",
            entries: latestEntries,
            handoff,
          })
        })
        // Only the accepted timeline page can acknowledge its event coverage.
        setConversationLastSeq(conversationId, response.next_seq ?? 0)
        displayedConversationIdRef.current = conversationId
        setDisplayedConversationId(conversationId)
        if (shouldReplaceTranscript) {
          setOlderMessagesCursor(response.page?.before ?? null)
          setHasOlderMessages(Boolean(response.page?.has_older && response.page.before))
        }
        hydratedConversationIdRef.current = conversationId
        setHydratedConversationId(conversationId)
        setHydratedTranscriptRun(handoffConfirmed ? terminalPageKey(conversationDetail, response, exposureSnapshot.terminalAtRequest) : null)
        setOlderMessagesError(null)
        return handoffConfirmed
      } catch (error) {
        if (
          shouldApplyConversationProjection({
            conversationId,
            selectedConversationId: currentConversationIdRef.current,
            requestId: projectionRequestId,
            latestRequestId: messageProjectionRequestRef.current,
          })
        ) {
          hydratedConversationIdRef.current = null
          setHydratedConversationId(null)
          // Background triggers may retry the same unread page. One failed
          // loading episode has one owner; a successful read re-arms feedback.
          if (historyFailureNotifiedRef.current !== failureKey) {
            historyFailureNotifiedRef.current = failureKey
            reportChatError(error, i18n.t("chat.gateway.loadConversationFailed"),
              i18n.t("chat.gateway.loadConversationFailedTitle"))
          }
        }
        throw error
      } finally {
        if (
          shouldApplyConversationProjection({
            conversationId,
            selectedConversationId: currentConversationIdRef.current,
            requestId: projectionRequestId,
            latestRequestId: messageProjectionRequestRef.current,
          })
        ) {
          setIsLoadingMessages(false)
        }
      }
    },
    [accessToken, resetEarlierRead, setConversationLastSeq, reduceCurrentTimeline, latestPageLoader, reportChatError, observedWorkspaceChanges, acceptStatistics, requestStatistics, acceptRetryEvents]
  )

  useSidebarReadReceipt(
    selectedConversation, hydratedTranscriptRun, visible && readingDialogue && isPageActive &&
      (!manuallyUnreadRun || manuallyUnreadRun !== terminalRunKey(currentConversationId ?? "", selectedConversation?.current_run)) &&
      displayedConversationId === currentConversationId && hydratedConversationId === currentConversationId,
    updateSidebar, syncLatestConversationMessagesPage,
  )

  React.useEffect(() => {
    if (!currentConversationId || !pendingTimelineReadKey || pendingTimelineReadRef.current === pendingTimelineReadKey) return
    pendingTimelineReadRef.current = pendingTimelineReadKey
    // A pending snapshot can arrive after an older history read has filtered the
    // head. Read after that fact, using the existing fresh/coalesced page loader.
    // One bounded recovery per snapshot/view; failures keep the row and error UI.
    void syncLatestConversationMessagesPage(currentConversationId, null, "fresh").catch(() => {})
  }, [currentConversationId, pendingTimelineReadKey, syncLatestConversationMessagesPage])

  React.useEffect(() => {
    assistantVisualScheduler.discardPending()
    messageProjectionRequestRef.current += 1
    if (
      currentConversationId &&
      skipNextConversationSyncRef.current === currentConversationId
    ) {
      skipNextConversationSyncRef.current = null
      return
    }

    runtimeControllerRef.current.disconnectAll()
    clearRecoveryTimer()
    activeStreamConversationIdRef.current = null
    activeRunIdRef.current = null
    terminalEventSeenRef.current = false
    recoveryRequestIdRef.current += 1
    recoveryInFlightRef.current = false
    updateStreamStatus("idle")
    assistantEntryIdRef.current = null
    // An explicit sidebar selection already applied the cached reading window.
    // Only route-driven selections need to restore it here.
    if (displayedConversationIdRef.current !== currentConversationId) {
      const cachedWindow = currentConversationId
        ? conversationWindowCacheRef.current.get(currentConversationId)
        : null
      applyConversationWindow(currentConversationId, cachedWindow)
    }
    hydratedConversationIdRef.current = null
    if (currentConversationId) {
      capabilityExposureConfirmedRef.current = null
      capabilityExposureSelectionRef.current = null
      capabilityExposurePolicyRef.current = null
      setCapabilityExposureSelection(null)
      setCapabilityExposurePolicy(null)
    }
    resetEarlierRead()

    if (!currentConversationId) {
      return
    }

    // The request owner reports only current-generation failures. Keep cached
    // content visible and consume this effect's already-reported rejection.
    void syncLatestConversationMessagesPage(currentConversationId, null, "coalesce").catch(() => {})
  }, [
    assistantVisualScheduler,
    applyConversationWindow,
    resetEarlierRead,
    clearRecoveryTimer,
    currentConversationId,
    reportChatError,
    syncLatestConversationMessagesPage,
    updateStreamStatus,
  ])

  const handleScrollToBottomClick = React.useCallback(() => {
    autoStickToBottomRef.current = true
    userScrollDirectionRef.current = null
    setShowScrollToBottom(false)
    scrollToBottom("auto")
  }, [scrollToBottom])

  const handleStreamingContentProgress = React.useCallback(() => {
    if (!autoStickToBottomRef.current) {
      return
    }

    scrollToBottom("auto")
  }, [scrollToBottom])

  function resetSeenCaches() {
  }

  function resetTurnState() {
    humanInputSubmissionGenerationRef.current += 1
    recoveryRequestIdRef.current += 1
    assistantEntryIdRef.current = null
    activeRunIdRef.current = null
    terminalEventSeenRef.current = false
    resetSeenCaches()
  }

  function applyAssistantEntryUpdate(
    current: ChatEntry[],
    updater: AssistantEntryUpdater,
    targetRunId?: string | null,
    targetInputSequence?: unknown
  ) {
    const targetInputSeq = typeof targetInputSequence === "number" && Number.isSafeInteger(targetInputSequence) ? targetInputSequence : undefined
    const normalizedRunId = targetRunId?.trim() || null
    const assistantId = targetInputSeq != null && normalizedRunId
      ? current.find((entry) => entry.role === "assistant" && entry.timelineUnitId === `run:${normalizedRunId}:anchor:${targetInputSeq + 1}`)?.id ?? null
      : normalizedRunId ? findAssistantEntryIdForRun(current, normalizedRunId) : assistantEntryIdRef.current
    if (!assistantId) {
      const provisional = updater(undefined)
      if (!provisional) return current
      const created = bindAssistantToHumanBoundary(provisional, current, targetInputSeq)
      assistantEntryIdRef.current = created.id
      return reduceCurrentTimeline(current, { type: "assistant-entry", entry: created })
    }

    const index = current.findIndex(
      (entry) => entry.role === "assistant" && entry.id === assistantId
    )
    if (index < 0) {
      const provisional = updater(undefined)
      if (!provisional) return current
      const created = bindAssistantToHumanBoundary(provisional, current, targetInputSeq)
      assistantEntryIdRef.current = created.id
      return reduceCurrentTimeline(current, { type: "assistant-entry", entry: created })
    }

    const existing = current[index]
    if (existing.role !== "assistant") return current

    const next = updater(existing)
    if (!next || next === existing) return current

    return reduceCurrentTimeline(current, { type: "assistant-entry", entry: bindAssistantToHumanBoundary(next, current, targetInputSeq) })
  }

  function updateAssistantEntry(
    updater: AssistantEntryUpdater,
    priority: VisualUpdatePriority = "immediate",
    runId: string | null = activeRunIdRef.current
  ) {
    assistantVisualScheduler.enqueue({ kind: "updater", updater, runId }, priority)
  }

  function ensureAssistantEntry(runtimeSelection?: {
    modelProfileId: string
    sandboxEnvironmentId: string
  }) {
    updateAssistantEntry((entry) => {
      if (entry) {
        return {
          ...entry,
          runId: entry.runId || !activeRunIdRef.current
            ? entry.runId
            : activeRunIdRef.current,
          modelProfileId:
            entry.modelProfileId ?? runtimeSelection?.modelProfileId ?? null,
          sandboxEnvironmentId:
            entry.sandboxEnvironmentId ??
            runtimeSelection?.sandboxEnvironmentId ??
            null,
        }
      }

      return {
        ...createAssistantEntry("streaming", activeRunIdRef.current),
        modelProfileId: runtimeSelection?.modelProfileId || null,
        sandboxEnvironmentId:
          runtimeSelection?.sandboxEnvironmentId || null,
      }
    })
  }

  function bindActiveAssistantRun(runId: string | null | undefined) {
    const normalized = runId?.trim()
    if (!normalized) {
      return
    }

    if (activeRunIdRef.current === normalized) return
    activeRunIdRef.current = normalized
    void refreshConversations().catch(() => {})
    updateAssistantEntry((entry) =>
      entry && !entry.runId
        ? {
            ...entry,
            runId: normalized,
          }
        : (entry ?? null)
    )
  }

  function bindTriggerUserMessage(event: GatewayChatStreamEvent) {
    if (event.event !== "run.started") return
    const triggerMessageId = objectValue(event.metadata)?.trigger_message_id
    if (typeof triggerMessageId !== "string" || !triggerMessageId.trim()) {
      return
    }
    const timelineUnitId = `message:${triggerMessageId.trim()}`
    setEntries((current) => {
      for (let index = current.length - 1; index >= 0; index -= 1) {
        const entry = current[index]
        if (entry.role !== "user" || entry.timelineUnitId) continue
        const next = [...current]
        next[index] = {
          ...entry,
          id: timelineUnitId,
          timelineUnitId,
          deliveryStatus: "received",
        }
        return next
      }
      return current
    })
  }

  function applyMainEvent(event: GatewayChatStreamEvent) {
    assistantVisualScheduler.enqueue(
      { kind: "event", event, runId: event.run_id ?? activeRunIdRef.current },
      "frame"
    )
  }

  function applySubagentEvent(event: GatewayChatStreamEvent) {
    assistantVisualScheduler.enqueue(
      { kind: "event", event, runId: event.run_id ?? activeRunIdRef.current },
      "frame"
    )
  }

  function upsertApprovalEntry(approval: ApprovalEntry) {
    setEntries(current => reconcilePendingApproval(current, approval))
  }

  function updateApprovalEntry(
    approval: ApprovalEntry,
    updater: (entry: ApprovalEntry) => ApprovalEntry
  ) {
    setEntries((current) => {
      const reconciled = approval.planReview ? reconcilePendingApproval(current, approval) : current
      return reconciled.map((entry) =>
        entry.role === "approval" && entry.runId === approval.runId && entry.needId === approval.needId
          ? updater(entry)
          : entry
      )
    })
  }

  function markAwaitingHuman(runId?: string | null) {
    humanInputSubmissionGenerationRef.current += 1
    const conversationId =
      activeStreamConversationIdRef.current ?? currentConversationIdRef.current
    const awaitingRunId = runId ?? activeRunIdRef.current
    terminalEventSeenRef.current = true
    recoveryRequestIdRef.current += 1
    recoveryInFlightRef.current = false
    clearRecoveryTimer()
    activeStreamConversationIdRef.current = null
    activeRunIdRef.current = null
    if (conversationId) {
      clearConversationResumeState(conversationId)
    }
    completeAssistantEntry(undefined, awaitingRunId)
    assistantEntryIdRef.current = null
    updateStreamStatus("completed")
    if (conversationId) {
      // AwaitingHuman is also a canonical handoff: the question must acquire its
      // message_seq before the user can submit the next timeline boundary.
      void syncLatestConversationMessagesPage(conversationId)
        .then(() => refreshConversations()).catch(() => {})
    }
  }

  function completeAssistantEntry(fallback?: string, runId = activeRunIdRef.current) {
    updateAssistantEntry((entry) => {
      if (!entry && !fallback?.trim()) {
        return null
      }

      const current = entry ?? createAssistantEntry("done", runId)

      const nextSubagents = Object.fromEntries(
        current.subagentOrder.map((subagentId) => {
          const subagent = current.subagents[subagentId]
          if (!subagent) {
            return [subagentId, createEmptySubagent(subagentId, subagentId)]
          }

          return [
            subagentId,
            {
              ...finalizePane(subagent),
              id: subagent.id,
              name: subagent.name,
              status: "done" as const,
            },
          ]
        })
      ) as Record<string, SubagentView>

      return {
        ...current,
        status: "done",
        pane: finalizePane(current.pane, fallback),
        subagents: nextSubagents,
      }
    }, "immediate", runId)
  }

  function removeGuidedOptimisticEntry(conversationId: string, optimisticId: string) {
    if (optimisticId.startsWith("message:")) return
    conversationWindowCacheRef.current.removeEntry(conversationId, optimisticId)
    if (currentConversationIdRef.current === conversationId) {
      setEntries((current) => current.filter((entry) => entry.id !== optimisticId))
    }
  }

  function beginGuidedUserTurn(content: string, id = createMessageId("user"), inputRequestId?: string) {
    setEntries((current) => current.some(entry => entry.id === id) ? current : [...current, { id, role: "user", content, inputRequestId, deliveryStatus: "sending", inputMode: "guided" }])
    return id
  }

  async function syncTerminalConversationMessages(
    conversationId: string,
    handoff: CanonicalAssistantHandoff | null
  ) {
    if (!handoff) {
      await syncLatestConversationMessagesPage(conversationId)
      return
    }

    for (const delayMs of TERMINAL_HANDOFF_RETRY_DELAYS_MS) {
      if (currentConversationIdRef.current !== conversationId) {
        return
      }
      if (delayMs > 0) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, delayMs))
      }
      const confirmed = await syncLatestConversationMessagesPage(
        conversationId,
        handoff
      )
      if (confirmed) {
        return
      }
    }
  }

  function finalizeConversationTurn(
    conversationId: string,
    runId: string | null,
    canonicalMessageSeqEnd: number | null
  ) {
    humanInputSubmissionGenerationRef.current += 1
    terminalEventSeenRef.current = true
    recoveryRequestIdRef.current += 1
    recoveryInFlightRef.current = false
    clearRecoveryTimer()
    activeStreamConversationIdRef.current = null
    completeAssistantEntry(undefined, runId)
    activeRunIdRef.current = null
    clearConversationResumeState(conversationId)
    assistantEntryIdRef.current = null
    updateStreamStatus("completed")
    const handoff = !runId || canonicalMessageSeqEnd == null
      ? null
      : { runId, messageSeqEnd: canonicalMessageSeqEnd }
    void refreshConversations().catch(() => {})
    void refreshPendingInputsForConversation(conversationId).catch(() => {})
    void syncTerminalConversationMessages(conversationId, handoff).catch(() => {})
  }

  function refreshFailedConversationProjection(conversationId: string) {
    void Promise.all([
      refreshConversations(),
      refreshPendingInputsForConversation(conversationId),
      syncLatestConversationMessagesPage(conversationId),
    ]).catch(() => {})
  }

  function settleConversationRecovery(conversation: Conversation) {
    const lifecycle = getConversationRunLifecycle(conversation)
    const runId = conversation.current_run?.id ?? null

    if (lifecycle === "active" || (lifecycle === "suspended" && conversation.current_run?.resume_mode === "automatic")) {
      return false
    }
    if (lifecycle === "awaiting_human") {
      markAwaitingHuman(runId)
      return true
    }
    if (lifecycle === "suspended") {
      terminalEventSeenRef.current = true
      clearConversationResumeState(conversation.id)
      recoveryRequestIdRef.current += 1
      recoveryInFlightRef.current = false
      clearRecoveryTimer()
      activeStreamConversationIdRef.current = null
      activeRunIdRef.current = null
      completeAssistantEntry(undefined, runId)
      assistantEntryIdRef.current = null
      updateStreamStatus("idle")
      return true
    }
    if (lifecycle === "failed") {
      terminalEventSeenRef.current = true
      recoveryRequestIdRef.current += 1
      recoveryInFlightRef.current = false
      clearRecoveryTimer()
      activeStreamConversationIdRef.current = null
      activeRunIdRef.current = null
      clearConversationResumeState(conversation.id)
      completeAssistantEntry(undefined, runId)
      assistantEntryIdRef.current = null
      updateStreamStatus("error")
      refreshFailedConversationProjection(conversation.id)
      return true
    }

    if (lifecycle === "completed") {
      finalizeConversationTurn(conversation.id, runId, null)
      return true
    }
    return false
  }

  function applyResumeResponse(
    response: ResumeRunResponse,
    conversationId: string
  ) {
    if (currentConversationIdRef.current !== conversationId) {
      void refreshConversations().catch(() => {})
      return
    }
    const observedRuntime = runtimeStoreRef.current.get(conversationId)
    if ((activeRunIdRef.current && response.run_id && activeRunIdRef.current !== response.run_id) ||
        (observedRuntime.runId === response.run_id && response.execution_epoch != null && observedRuntime.executionEpoch != null &&
         response.execution_epoch < observedRuntime.executionEpoch)) return
    if (response.run_id && response.execution_epoch != null) {
      runtimeStoreRef.current.dispatch(conversationId, {
        type: "connect", runId: response.run_id, executionEpoch: response.execution_epoch,
      })
    }
    if (response.input_message) {
      const canonicalEntries = mapConversationMessagesToEntries([response.input_message])
      setEntries((current) => reduceCurrentTimeline(current, {
        type: "canonical-patch", entries: canonicalEntries,
      }))
    }
    const forwardMessages = Array.isArray(response.forward_messages)
      ? response.forward_messages
      : []
    const canonicalForwardMessages = forwardMessages.map((message) => {
      const messageMetadata = objectValue(message.metadata)
      return {
        role: message.role,
        messageType: message.message_type,
        content: message.content,
        reasoningContent:
          typeof messageMetadata?.reasoning_content === "string"
            ? messageMetadata.reasoning_content
            : null,
        metadata: messageMetadata,
        scope: message.scope,
        runId: response.run_id,
        conversationId,
      }
    })
    const hasForwardAssistantOutput = hasCanonicalAssistantOutput(
      canonicalForwardMessages
    )
    if (forwardMessages.length > 0) {
      const projectedEvents = canonicalMessagesToGatewayEvents(
        canonicalForwardMessages,
        {
          stream: "resume",
          phase: "resume",
          defaultRunId: response.run_id,
          conversationId,
        }
      )
      projectedEvents.forEach(event => {
        notifyWorkspaceOutputEvent(event, observedWorkspaceChanges)
        applyEvent(event)
      })
    }

    const pendingApproval = approvalNeedFromRaw(response.pending_need, {
      runId: response.run_id ?? null,
      sessionKey: response.session_key ?? null,
    })
    if (pendingApproval) {
      upsertApprovalEntry(pendingApproval)
      markAwaitingHuman(pendingApproval.runId)
      return
    }

    const pendingUserInput = userInputNeedFromRaw(response.pending_need, {
      runId: response.run_id ?? null,
      sessionKey: response.session_key ?? null,
    })
    if (pendingUserInput) {
      ensureAssistantEntry()
      updateAssistantEntry((entry) => {
        const current = entry ?? createAssistantEntry("streaming", pendingUserInput.runId)
        const existing = current.pane.tools[pendingUserInput.needId]
        return {
          ...current,
          runId: current.runId ?? pendingUserInput.runId,
          pane: upsertToolInPane(current.pane, pendingUserInput.needId, {
            id: pendingUserInput.needId,
            name: "request_user_input",
            input:
              existing?.input || JSON.stringify({ questions: pendingUserInput.questions }),
            output: existing?.output || "",
            status: "waiting",
            runId: pendingUserInput.runId,
            sessionKey: pendingUserInput.sessionKey,
          }),
        }
      })
      markAwaitingHuman(pendingUserInput.runId)
      return
    }

    const resumedRunState = response.run_state?.trim().toLowerCase()
    if (resumedRunState === "streaming" || resumedRunState === "resuming") {
      void resumeConversationStream(conversationId, response.run_id, undefined, "human-resume")
      void refreshConversations().catch(() => {})
      return
    }
    if (resumedRunState === "failed") {
      terminalEventSeenRef.current = true
      activeRunIdRef.current = null
      updateStreamStatus("error")
      updateAssistantEntry((entry) =>
        entry
          ? {
              ...entry,
              status: "error",
              pane: finalizePane(entry.pane),
            }
          : null
      )
      refreshFailedConversationProjection(conversationId)
      return
    }
    if (resumedRunState === "awaiting_human") {
      markAwaitingHuman(response.run_id ?? null)
      return
    }
    if (resumedRunState === "suspended" || !["completed", "cancelled"].includes(resumedRunState ?? "")) {
      // A receipt does not carry all continuation controls. Observe the canonical
      // run until it explicitly reaches a terminal state.
      void resumeConversationStream(conversationId, response.run_id, undefined, "human-resume")
      void refreshConversations().catch(() => {})
      return
    }

    if (response.output?.trim() && !hasForwardAssistantOutput) {
      assistantEntryIdRef.current = null
      ensureAssistantEntry()
      completeAssistantEntry(response.output)
    }

    terminalEventSeenRef.current = true
    recoveryRequestIdRef.current += 1
    recoveryInFlightRef.current = false
    clearRecoveryTimer()
    if (activeStreamConversationIdRef.current === conversationId) {
      activeStreamConversationIdRef.current = null
    }
    if (!response.run_id || activeRunIdRef.current === response.run_id) {
      activeRunIdRef.current = null
    }
    clearConversationResumeState(conversationId)
    updateStreamStatus("completed")
    void Promise.all([
      refreshConversations(),
      syncLatestConversationMessagesPage(conversationId),
      refreshPendingInputsForConversation(conversationId),
    ])
  }

  function applyEvent(event: GatewayChatStreamEvent) {
    const identity = getConversationEventIdentity(event)
    if (!identity) {
      console.warn("Ignoring gateway event without conversation/run identity", event)
      return
    }
    if (
      !eventBelongsToConversation(event, currentConversationIdRef.current)
    ) {
      void refreshConversations().catch(() => {})
      return
    }

    const contextRecord = readContextRecordEvent(event)
    if (contextRecord) {
      const entry = contextRecordEntry(contextRecord)
      if (entry) setEntries(current => reduceCurrentTimeline(current, { type: "context-record", entry }))
      return
    }
    if (event.event === "conversation.goal_changed") refreshGoal()
    if (event.event === "conversation.plan_changed" || (event.event === "conversation.todo_changed" && !event.metadata?.child_id)) {
      planning.refresh()
      return
    }
    if (event.event === "conversation.plan_review_submitted") {
      void syncLatestConversationMessagesPage(identity.conversationId, null, "coalesce").catch(() => {})
      return
    }
    if (event.event === "conversation.task_result" || event.event === "conversation.goal_changed") {
      void syncLatestConversationMessagesPage(identity.conversationId, null, "coalesce").catch(() => {})
      return
    }
    if (event.event === "model.attempt.settled" || event.event === "model.retry.scheduled" || event.event === "model.retry.started") {
      const run = runtimeStoreRef.current.get(identity.conversationId).currentRun
      if (run?.id === identity.runId && run.execution_epoch === event.metadata?.execution_epoch) {
        acceptRetryEvents(identity.conversationId, [event])
      }
      return
    }
    if (event.event === "input.accepted") {
      const receipt = objectValue(event.metadata?.input_progress)
      const progress = parseInputProgress(receipt)
      const needsSource = event.metadata?.replayed === true && receipt && !("agent_report" in receipt)
      if (progress && progress.conversation_id === identity.conversationId && progress.run_id === identity.runId) {
        if (progress.kind === "guided") {
          completeAssistantEntry()
          assistantEntryIdRef.current = null
        }
        setEntries((current) => reduceCurrentTimeline(current, {
          type: "input-progress", progress, content: event.content ?? (needsSource ? "" : undefined), awaitingReportSource: Boolean(needsSource),
        }))
      }
      if (event.metadata?.replayed !== true) {
        void syncLatestConversationMessagesPage(identity.conversationId, null, "coalesce").catch(() => {})
      }
      return
    }
    if ((event.event.startsWith("pending_input_") || event.event === "run.started") && event.metadata?.replayed !== true) {
      // Invalidate older pending GETs synchronously; the new response owns queue and reason together.
      pendingInputRequestRef.current += 1
      void refreshPendingInputsForConversation(identity.conversationId).catch(() => {})
      void syncLatestConversationMessagesPage(identity.conversationId).catch(() => {})
    }

    // ── Pending Input 事件 ──
    if (event.event === "pending_input_queued") {
      // A wakeup cannot project placement without the authoritative snapshot.
      // The refresh above owns queue contents, blockers and revision together.
      return
    }
    if (event.event === "pending_input_guided") {
      const id = parsePendingInputId(event)
      if (id != null) {
        const snapshot = pendingInputProjectionRef.current
        if (snapshot?.conversationId === identity.conversationId) snapshot.inputs = snapshot.inputs.filter((item) => item.pendingId !== id)
        setPreInputQueue((prev) => prev.filter((q) => q.id !== `db-${id}`))
      }
      return
    }
    if (event.event === "pending_input_consuming") {
      const id = parsePendingInputId(event)
      if (id != null) {
        const snapshot = pendingInputProjectionRef.current
        if (snapshot?.conversationId === identity.conversationId) snapshot.inputs = snapshot.inputs.filter((item) => item.pendingId !== id)
        setPreInputQueue((prev) => prev.filter((q) => q.id !== `db-${id}`))
      }
      return
    }
    if (event.event === "pending_input_cancelled") {
      const id = parsePendingInputId(event)
      if (id != null) {
        setPreInputQueue((prev) => prev.filter((q) => q.id !== `db-${id}`))
      }
      return
    }

    // Replay lifecycle still enters the runtime reducer, but old questions must
    // not terminate this observer or reopen an already answered blocking need.
    if (event.metadata?.replayed === true &&
        (approvalNeedFromEvent(event) || userInputNeedFromEvent(event))) {
      if (isToolEvent(event.event)) applyMainEvent(event)
      return
    }

    const approvalEntry = approvalNeedFromEvent(event)
    if (approvalEntry) {
      // The same event can settle a tool occurrence and announce its need.
      // Commit the tool projection before rendering the separate approval row.
      if (isToolEvent(event.event)) applyMainEvent(event)
      assistantVisualScheduler.flushNow()
      upsertApprovalEntry(approvalEntry)
      if (event.event === "run.awaiting_human") {
        markAwaitingHuman(approvalEntry.runId)
      }
      return
    }

    const userInputNeed = userInputNeedFromEvent(event)
    if (userInputNeed) {
      ensureAssistantEntry()
      updateAssistantEntry((entry) =>
        projectConversationUserInputNeed(entry ?? undefined, event, userInputNeed)
      )
      if (event.event === "run.awaiting_human") {
        markAwaitingHuman(userInputNeed.runId)
      }
      return
    }

    if (event.event === "run.failed") {
      humanInputSubmissionGenerationRef.current += 1
      const conversationId = identity.conversationId
      recoveryRequestIdRef.current += 1
      recoveryInFlightRef.current = false
      clearRecoveryTimer()
      if (activeStreamConversationIdRef.current === conversationId) {
        activeStreamConversationIdRef.current = null
      }
      if (activeRunIdRef.current === identity.runId) {
        activeRunIdRef.current = null
      }
      if (conversationId) {
        clearConversationResumeState(conversationId)
      }
      updateStreamStatus("error")
      refreshFailedConversationProjection(conversationId)
      updateAssistantEntry((entry) =>
        entry
          ? {
              ...entry,
              status: "error",
              pane: finalizePane(entry.pane),
            }
          : null
      )
      return
    }

    if (event.event === "run.suspended") {
      const runtime = runtimeStoreRef.current.get(identity.conversationId)
      if (runtime.currentRun) settleConversationRecovery({
        ...selectedConversation!, id: identity.conversationId, current_run: runtime.currentRun,
      })
      return
    }

    if (
      event.event === "run.completed" ||
      event.event === "run.cancelled"
    ) {
      const conversationId = identity.conversationId
      if (conversationId) {
        finalizeConversationTurn(
          conversationId,
          identity.runId,
          terminalCanonicalMessageSeqEnd(event)
        )
      } else {
        terminalEventSeenRef.current = true
        recoveryRequestIdRef.current += 1
        recoveryInFlightRef.current = false
        clearRecoveryTimer()
        activeStreamConversationIdRef.current = null
        activeRunIdRef.current = null
        if (conversationId) {
          clearConversationResumeState(conversationId)
        }
        completeAssistantEntry()
        assistantEntryIdRef.current = null
        updateStreamStatus("completed")
      }
      return
    }

    if (isSubScope(event)) {
      applySubagentEvent(event)
      return
    }

    if (streamStatusRef.current === "recovering") {
      // Business events may also arrive through HTTP catch-up.
      updateStreamStatus("streaming")
    }

    applyMainEvent(event)
  }

  const recoverConversationEvents = React.useEffectEvent(
    async (conversationId: string) => {
      if (!accessToken || !conversationId || currentConversationIdRef.current !== conversationId ||
          recoveryInFlightRef.current) return
      if (terminalEventSeenRef.current || streamStatusRef.current === "error") {
        clearRecoveryTimer()
        return
      }
      const readIdentity = () => {
        const runtime = runtimeStoreRef.current.get(conversationId)
        return {
          conversationId: currentConversationIdRef.current,
          runId: activeRunIdRef.current ?? runtime.runId,
          executionEpoch: runtime.executionEpoch,
          generation: humanInputSubmissionGenerationRef.current,
        }
      }
      const expected = readIdentity()
      const requestId = ++recoveryRequestIdRef.current
      const ownsRequest = () => requestId === recoveryRequestIdRef.current
      const isCurrent = () => ownsRequest() && matchesConversationOperation(expected, readIdentity())
      const canScheduleRecovery = () => ownsRequest() &&
        currentConversationIdRef.current === conversationId &&
        humanInputSubmissionGenerationRef.current === expected.generation &&
        !terminalEventSeenRef.current && activeStreamConversationIdRef.current === conversationId &&
        !runtimeControllerRef.current.hasConnection(conversationId) &&
        (streamStatusRef.current === "streaming" || streamStatusRef.current === "recovering")
      recoveryInFlightRef.current = true
      let replaySucceeded = false
      try {
        const afterSeq = conversationSeqRef.current.get(conversationId)
        const response = await getConversationEvents(accessToken, conversationId, { afterSeq, max: 200 })
        if (!isCurrent()) return
        for (const envelope of response.events) {
          if (!isCurrent()) break
          if (envelope.type === "event") {
            const identity = getConversationEventIdentity(envelope.event)
            if (identity?.conversationId === conversationId && expected.runId &&
                identity.runId !== expected.runId && !isConversationScopedEvent(envelope.event)) {
              // Scanning history advances even when another run is not projected.
              setConversationLastSeq(conversationId, envelope.event.seq)
              continue
            }
          }
          applyEnvelopeEvent(envelope)
          // This synchronous batch may itself observe a newer canonical epoch.
          expected.executionEpoch = runtimeStoreRef.current.get(conversationId).executionEpoch
        }
        if (!isCurrent()) return
        if (response.events.length === 0 && !terminalEventSeenRef.current) {
          const conversation = await getConversation(accessToken, conversationId)
          if (!isCurrent()) return
          const runtime = runtimeStoreRef.current.dispatch(conversationId, {
            type: "run-snapshot", run: conversation.current_run ?? null, admission: conversation.admission,
          })
          if (runtime.runId !== expected.runId) {
            runtimeControllerRef.current.disconnect(conversationId)
            recoveryRequestIdRef.current += 1
            recoveryInFlightRef.current = false
            activeStreamConversationIdRef.current = null
            activeRunIdRef.current = null
            updateStreamStatus("idle")
            void refreshConversations().catch(() => {})
            if (runtime.currentRun && getLiveConversationRun({ ...conversation, current_run: runtime.currentRun })) {
              void resumeConversationStream(conversationId, runtime.runId)
            }
            return
          }
          expected.executionEpoch = runtime.executionEpoch
          settleConversationRecovery({ ...conversation, current_run: runtime.currentRun ?? conversation.current_run })
        }
        if (isCurrent()) {
          replaySucceeded = true
          recoveryFailureNotifiedRef.current = null
        }
      } catch (recoveryError) {
        if (isCurrent() && !terminalEventSeenRef.current) {
          updateStreamStatus("recovering")
          const failureKey = JSON.stringify([currentSessionId, conversationId, expected.runId, expected.executionEpoch])
          runtimeStoreRef.current.dispatch(conversationId, { type: "recovering" })
          if (recoveryFailureNotifiedRef.current !== failureKey) {
            recoveryFailureNotifiedRef.current = failureKey
            reportChatError(recoveryError, i18n.t("chat.gateway.reconnectFailed"),
              i18n.t("chat.gateway.reconnectFailedTitle"))
          }
        }
      } finally {
        if (ownsRequest()) {
          recoveryInFlightRef.current = false
          if (canScheduleRecovery()) {
            clearRecoveryTimer()
            recoveryTimerRef.current = window.setTimeout(() => {
              if (!canScheduleRecovery()) return
              const { currentRun } = runtimeStoreRef.current.get(conversationId)
              const liveRun = getLiveConversationRun({ current_run: currentRun })
              if (replaySucceeded && isCurrent() && liveRun && liveRun.id === expected.runId) {
                // Use the last reduced event, including any HTTP replay, as the SSE cursor.
                void resumeConversationStream(conversationId, liveRun.id, undefined, "reconnect")
              } else {
                void recoverConversationEvents(conversationId)
              }
            }, STREAM_RECOVERY_DELAY_MS)
          }
        }
      }
    }
  )

  const resumeConversationStream = React.useEffectEvent(
    async (
      conversationId: string,
      runId?: string | null,
      afterSeq?: number | null,
      reason: "observe" | "human-resume" | "reconnect" = "observe"
    ) => {
      if (!accessToken || !conversationId) {
        return
      }

      clearRecoveryTimer()
      recoveryRequestIdRef.current += 1
      recoveryInFlightRef.current = false
      if (reason !== "reconnect") {
        resetTurnState()
        // Human input is a canonical user boundary, even when the run id is unchanged.
        assistantEntryIdRef.current = reason === "human-resume"
          ? null
          : findAssistantEntryIdForRun(entriesRef.current, runId)
      }
      const generation = humanInputSubmissionGenerationRef.current
      const isCurrentConnection = () => currentConversationIdRef.current === conversationId &&
        humanInputSubmissionGenerationRef.current === generation

      activeStreamConversationIdRef.current = conversationId
      activeRunIdRef.current = runId ?? null
      const cursor = afterSeq ?? conversationSeqRef.current.get(conversationId) ?? null
      updateStreamStatus("streaming")
      // A reload first hydrates its own durable event coverage. The live cursor
      // belongs to the in-memory timeline and is not written on every event.
      writeConversationResumeState({
        conversationId,
        runId: runId ?? null,
        afterSeq: cursor,
      })

      try {
        const outcome = await runtimeControllerRef.current.connect(
          conversationId,
          runId ?? null,
          cursor,
          (envelope) => {
            if (isCurrentConnection()) applyEnvelopeEvent(envelope)
          },
          (targetConversationId, targetRunId, cursor, signal, onEnvelope, onOpen) =>
            subscribeConversationEvents(accessToken, targetConversationId, {
              runId: targetRunId,
              afterSeq: cursor,
              signal,
              onOpen: () => {
                onOpen()
                if (!signal.aborted && isCurrentConnection()) recoveryFailureNotifiedRef.current = null
              },
              onEnvelope,
            })
        )

        if (!isCurrentConnection()) return
        if (outcome === "aborted") {
          clearRecoveryTimer()
          activeStreamConversationIdRef.current = null
          activeRunIdRef.current = null
          updateStreamStatus("idle")
          return
        }
        if (!terminalEventSeenRef.current) {
          updateStreamStatus("recovering")
          await recoverConversationEvents(conversationId)
        }
      } catch {
        if (!isCurrentConnection()) return
        // The controller retains the transport error; notify only if catch-up
        // also fails, once for this recovery episode.
        updateStreamStatus("recovering")
        await recoverConversationEvents(conversationId)
      }
    }
  )

  const applyEnvelopeEvent = React.useEffectEvent((envelope: GatewayChatStreamEnvelope) => {
    if (envelope.type === "receipt") {
      return
    }

    if (envelope.type === "event") {
      const identity = getConversationEventIdentity(envelope.event)
      if (!identity) {
        console.warn(
          "Ignoring gateway envelope without conversation/run identity",
          envelope
        )
        return
      }
      const previousRuntime = runtimeStoreRef.current.get(identity.conversationId)
      const acceptsLifecycle = acceptsRunLifecycleEvent(previousRuntime, envelope.event)
      const nextRuntime = runtimeStoreRef.current.applyEvent(envelope.event)
      if (!nextRuntime || nextRuntime === previousRuntime) {
        return
      }
      setConversationLastSeq(identity.conversationId, envelope.event.seq)
      if (!acceptsLifecycle) return
      notifyWorkspaceOutputEvent(envelope.event, observedWorkspaceChanges)
      if (currentConversationIdRef.current !== identity.conversationId) {
        void refreshConversations().catch(() => {})
        return
      }
      if (!isConversationScopedEvent(envelope.event)) {
        bindTriggerUserMessage(envelope.event)
        if (nextRuntime.runId === identity.runId) bindActiveAssistantRun(identity.runId)
      }
    }

    if (envelope.type === "error") {
      const errorMessage = formatSendErrorMessage(envelope.error)
      updateStreamStatus("recovering")
      const conversationId =
        activeStreamConversationIdRef.current ?? currentConversationIdRef.current
      if (conversationId) {
        runtimeStoreRef.current.dispatch(conversationId, { type: "recovering", error: errorMessage })
      }
      // The error is the stream's last frame. Its close owns the catch-up.
      return
    }

    // The runtime reducer above accepts each durable sequence only once. Do not
    // retain a second copy of every payload as a deduplication fingerprint.
    applyEvent(envelope.event)
  })

  const syncConversationIfBehind = React.useEffectEvent(
    async (conversationId: string | null | undefined) => {
      if (!accessToken || !conversationId) {
        return
      }

      if (catchupInFlightRef.current) {
        return
      }

      const activeConversationId =
        activeStreamConversationIdRef.current ?? currentConversationIdRef.current
      const status = streamStatusRef.current
      if (
        conversationId === activeConversationId &&
        (status === "streaming" || status === "recovering")
      ) {
        void recoverConversationEvents(conversationId)
        return
      }

      // A failed run keeps its error UI; conversation facts still arrive from
      // independent tasks after that failure.
      catchupInFlightRef.current = true
      const view = { ...sendViewRef.current }
      try {
        const hasCursor = conversationSeqRef.current.has(conversationId)
        if (hydratedConversationIdRef.current !== conversationId || !hasCursor) {
          // History loading owns its notification, including coalesced reads.
          await syncLatestConversationMessagesPage(conversationId, null, "coalesce").catch(() => {})
          return
        }

        const afterSeq = conversationSeqRef.current.get(conversationId)
        const response = await getConversationEvents(
          accessToken,
          conversationId,
          {
            afterSeq,
            max: 1,
          }
        )

        if (currentConversationIdRef.current !== conversationId) return
        if (response.events.length > 0) {
          refreshGoal()
          await Promise.all([
            refreshConversations(),
            syncLatestConversationMessagesPage(conversationId).catch(() => {}),
            refreshPendingInputsForConversation(conversationId),
          ])
          return
        }

        setConversationLastSeq(conversationId, response.next_seq ?? afterSeq ?? 0)
      } catch (catchupError) {
        if (sendViewRef.current.session !== view.session || sendViewRef.current.generation !== view.generation ||
          currentConversationIdRef.current !== conversationId) return
        reportChatError(
          catchupError,
          i18n.t("chat.gateway.syncFailed"),
          i18n.t("chat.gateway.syncFailedTitle")
        )
      } finally {
        catchupInFlightRef.current = false
      }
    }
  )

  useActivePageRefresh(
    () => {
      const conversationId =
        activeStreamConversationIdRef.current ?? currentConversationIdRef.current
      if (conversationId) {
        return syncConversationIfBehind(conversationId)
      }
    },
    { enabled: Boolean(accessToken) }
  )

  React.useEffect(() => {
    if (!accessToken || !currentConversationId) {
      return
    }

    if (hydratedConversationId !== currentConversationId) {
      return
    }

    if (activeStreamConversationIdRef.current) {
      return
    }

    void syncConversationIfBehind(currentConversationId)
  }, [
    accessToken,
    currentConversationId,
    hydratedConversationId,
  ])

  React.useEffect(() => {
    if (!accessToken || !currentConversationId) {
      return
    }

    if (hydratedConversationId !== currentConversationId) {
      return
    }

    if (
      streamStatusRef.current === "streaming" ||
      streamStatusRef.current === "recovering" ||
      activeStreamConversationIdRef.current
    ) {
      return
    }

    const pendingMatches = readConversationResumeState(currentConversationId)
    const liveRunId = selectedLiveRun?.id ?? null
    const resumeCursor = getLiveRunResumeCursor(
      liveRunId,
      conversationSeqRef.current.get(currentConversationId)
    )

    if (
      pendingMatches &&
      (!resumeCursor || pendingMatches.runId !== resumeCursor.runId)
    ) {
      clearConversationResumeState(currentConversationId)
    }

    if (!resumeCursor) {
      return
    }

    const afterSeq =
      resumeCursor.afterSeq ??
      conversationSeqRef.current.get(currentConversationId) ??
      null

    void resumeConversationStream(
      currentConversationId,
      resumeCursor.runId,
      afterSeq
    )
  }, [
    accessToken,
    currentConversationId,
    hydratedConversationId,
    selectedConversation?.current_run_id,
    selectedLiveRun?.id,
  ])

  function applyInputReceipt(
    receipt: Extract<GatewayChatStreamEnvelope, { type: "receipt" }>,
    content: string,
    images: import("@/lib/api/images").ImageReference[] | undefined,
  ) {
    if (!["queued", "consuming", "consumed"].includes(receipt.status)) return
    const current = runtimeStoreRef.current.get(receipt.conversation_id).admission
    if (current && (!receipt.admission || receipt.admission.revision < current.revision ||
        receipt.admission.generation < current.generation)) return
    if (entriesRef.current.some(entry => entry.role === "user" && entry.id === `message:${receipt.message_id}` &&
        entry.inputProgress?.phase === "accepted")) return
    const queued = receipt.status === "queued"
    const inTimeline = !queued || receipt.queued_in_timeline === true
    const id = `db-${receipt.pending_id}`
    if (queued) {
      setPreInputQueue(current => current.some(item => item.id === id) ? current : [...current, {
        id, messageId: receipt.message_id, content, status: "queued", inTimeline,
      }])
    } else {
      // A claimed receipt supersedes an older pending projection even when the
      // canonical history read is still in flight. It does not create a run.
      const projection = pendingInputProjectionRef.current
      if (projection?.conversationId === receipt.conversation_id) {
        pendingInputProjectionRef.current = { ...projection,
          inputs: projection.inputs.filter(input => input.messageId !== receipt.message_id) }
      }
      setPreInputQueue(current => current.filter(item => item.messageId !== receipt.message_id))
    }
    if (inTimeline) {
      displayedConversationIdRef.current = receipt.conversation_id
      setDisplayedConversationId(receipt.conversation_id)
    }
    if (inTimeline) setEntries(current => reduceCurrentTimeline(current, {
      type: "user-entry", entry: {
        id: `message:${receipt.message_id}`, timelineUnitId: `message:${receipt.message_id}`,
        role: "user", content, images, deliveryStatus: "received",
        inputProgress: {
          message_id: receipt.message_id, conversation_id: receipt.conversation_id,
          input_request_id: receipt.input_request_id ?? undefined,
          kind: "pre_input", phase: queued ? "queued" : "received", queued_in_timeline: queued,
          run_id: null, run_state: null, execution_epoch: null, run_version: null,
        },
      },
    }))
  }

  function clearConversation() {
    messageProjectionRequestRef.current += 1
    setEntries([])
    entriesRef.current = []
    setDisplayedConversationId(null)
    displayedConversationIdRef.current = null
    hydratedConversationIdRef.current = null
    setHydratedConversationId(null)
    setIsLoadingMessages(false)
    setIsSubmittingInput(false)
    setRenderedEntryLimit(INITIAL_RENDERED_ENTRY_COUNT)
    resetEarlierRead()
    setOlderMessagesCursor(null)
    setHasOlderMessages(false)
    resetTurnState()
    clearRecoveryTimer()
    activeStreamConversationIdRef.current = null
    activeRunIdRef.current = null
    recoveryRequestIdRef.current += 1
    recoveryInFlightRef.current = false
    setShowScrollToBottom(false)
    autoStickToBottomRef.current = true
    lastViewportScrollTopRef.current = 0
    userScrollDirectionRef.current = null
  }

  function refreshCapabilityExposureDraft() {
    capabilityExposurePolicyRequestRef.current += 1
    setCapabilityExposureDraftStatus("loading")
    setCapabilityExposureDraftRevision((revision) => revision + 1)
  }

  const newSessionAction = React.useContext(NewSessionAction)
  React.useLayoutEffect(() => {
    if (!newSessionAction) return
    newSessionAction.current = startNewChat
    return () => { newSessionAction.current = null }
  })

  async function startNewChat(directory?: ConversationWorkingDirectory | null) {
    const identity = getConversationSelectionIdentity()
    const preferredDirectory = directory === undefined
      ? workingDirectories.find(item => item.id === selectedConversation?.working_directory_id) ?? draftDirectory
      : directory
    if (presetDraft && onNewChat) {
      // An explicit directory starts a fresh draft. Plain New session restores
      // the regular draft, including its directory, attachments and pending input.
      if (directory === undefined) { await onNewChat(); return }
      const draftGeneration = createIdempotencyKey("directory")
      setDraftWorkingDirectory({ sessionId: identity.sessionId, draftGeneration,
        directoryId: directory?.id ?? null, sandboxOverride: null })
      await onNewChat(draftGeneration)
      return
    }
    const result = onNewChat?.()
    if (!onNewChat) advanceNewDraft()
    if (result instanceof Promise ? await result === false : result === false) return
    const current = getConversationSelectionIdentity()
    if (identity.sessionId !== current.sessionId || identity.version !== current.version) return
    runDraft.update(null)
    if (currentConversationIdRef.current === null) {
      imageDraft.detach()
      setComposer("")
    }
    capabilityExposureDraftDirtyRef.current = false
    capabilityExposureConfirmedRef.current = null
    capabilityExposureSelectionRef.current = null
    capabilityExposurePolicyRef.current = null
    setCapabilityExposureSelection(null)
    setCapabilityExposurePolicy(null)
    refreshCapabilityExposureDraft()
    selectConversationTarget(null)
    runtimeControllerRef.current.disconnectAll()
    updateStreamStatus("idle")
    clearConversation()
    if (preferredDirectory) {
      setDraftWorkingDirectory({ sessionId: identity.sessionId, draftGeneration: `new:${newDraftGeneration + 1}`,
        directoryId: preferredDirectory.id, sandboxOverride: null })
    }
  }

  function handleManualCompaction() {
    const conversation = currentConversationId
    const selection = getConversationSelectionIdentity()
    const session = selection.sessionId
    const modelProfileId = selectedModelProfileId
    const previous = manualCompactionRequest.current
    if (!canManuallyCompact || !conversation || !session || previous?.pending || !accessToken ||
        session !== currentSessionId || displayedConversationIdRef.current !== conversation) return false
    const reusable = previous?.conversation === conversation && previous.session === session && previous.modelProfileId === modelProfileId
    if (!reusable && !requireRequestIdSupport("chat.contextRecords.failed")) return false
    const ownsNavigation = captureConversationNavigation()
    const ownsSelection = () => {
      const current = getConversationSelectionIdentity()
      return ownsNavigation() && currentConversationIdRef.current === conversation &&
        current.sessionId === session && current.version === selection.version
    }
    const id = reusable ? previous.id : globalThis.crypto.randomUUID()
    const request = { conversation, session, modelProfileId, id, pending: true }
    manualCompactionRequest.current = request
    setCompactingConversation(conversation)
    async function submit(token: string, target: string, sessionId: string) {
      let retry = false
      try {
        const record = await compactConversation(token, target, id, sessionId, modelProfileId)
        const entry = record.conversation_id === target ? contextRecordEntry(record) : null
        if (!entry) throw new Error(i18n.t("chat.contextRecords.invalidReceipt"))
        if (ownsSelection()) setEntries(current => ownsSelection() ? reduceCurrentTimeline(current, { type: "context-record", entry }) : current)
      } catch (error) {
        const problem = normalizeAppError(error)
        retry = Boolean(problem.recoverable)
        if (ownsSelection()) notify.error({ title: i18n.t("chat.contextRecords.failed"), description: problem.message })
      } finally {
        request.pending = false
        if (!retry) manualCompactionRequest.current = null
        setCompactingConversation(null)
      }
    }
    void submit(accessToken, conversation, session)
    return true
  }

  const handleForkReply = React.useCallback(async (messageSeq: number) => {
    const source = currentConversationId
    const selection = getConversationSelectionIdentity()
    if (!source || !accessToken || !selection.sessionId || selection.sessionId !== currentSessionId ||
        selection.version !== imageReferenceSelectionVersion || currentConversationIdRef.current !== source ||
        displayedConversationIdRef.current !== source) return

    const pending = forkRequestRef.current
    if (pending?.sessionId === selection.sessionId && pending.version === selection.version) return
    const request = { sessionId: selection.sessionId, version: selection.version, messageSeq }
    const lifecycle = submissionLifecycleRef.current
    const ownsNavigation = captureConversationNavigation()
    forkRequestRef.current = request
    setForkingReply(request)
    const ownsSelection = () => {
      const current = getConversationSelectionIdentity()
      return ownsNavigation() && current.sessionId === request.sessionId && current.version === request.version &&
        currentConversationIdRef.current === source && lifecycle === submissionLifecycleRef.current
    }
    try {
      const fork = await forkConversation(source, messageSeq)
      if (ownsSelection()) {
        selectConversationTarget(fork.id)
        onReveal?.(fork.id)
      }
    } catch (error) {
      if (ownsSelection()) notify.error({ title: i18n.t("presentation.forkFailed"), description: normalizeAppError(error).message })
    } finally {
      if (forkRequestRef.current === request) {
        forkRequestRef.current = null
        if (lifecycle === submissionLifecycleRef.current) setForkingReply(null)
      }
    }
  }, [accessToken, currentConversationId, currentSessionId, forkConversation, getConversationSelectionIdentity,
    imageReferenceSelectionVersion, onReveal, selectConversationTarget])

  async function handleStop() {
    const conversationId =
      activeStreamConversationIdRef.current ?? currentConversationIdRef.current

    if (!conversationId || !accessToken) {
      runtimeControllerRef.current.disconnectAll()
      return
    }

    const runtime = runtimeStoreRef.current.get(conversationId)
    const expected = {conversationId,runId:runtime.runId ?? activeRunIdRef.current,
      executionEpoch:runtime.executionEpoch,generation:sendViewRef.current.generation}
    const session = sendViewRef.current.session
    const ownsOperation = () => {
      const current = runtimeStoreRef.current.get(conversationId)
      return session === sendViewRef.current.session && matchesConversationOperation(expected, {
        conversationId:currentConversationIdRef.current,runId:current.runId ?? activeRunIdRef.current,
        executionEpoch:current.executionEpoch,generation:sendViewRef.current.generation,
      })
    }

    try {
      await stopConversationRun(accessToken, conversationId)
      if (!ownsOperation()) return
      pendingInputRequestRef.current += 1
      try {
        await Promise.all([refreshConversations(), refreshPendingInputsForConversation(conversationId)])
      } catch (caught) {
        if (ownsOperation()) reportChatError(caught, i18n.t("chat.gateway.syncFailed"),
          i18n.t("chat.gateway.syncFailedTitle"))
      }
    } catch (stopError) {
      if (!ownsOperation()) return
      reportChatError(
        stopError,
        i18n.t("chat.gateway.stopFailed"),
        i18n.t("chat.gateway.stopFailedTitle")
      )
    }
  }

  function currentApproval(entryId: string) {
    const pending = selectedPendingApproval
    if (!pending?.runId) return null
    const entry = conversationEntries.find(
      (item): item is ApprovalEntry =>
        item.role === "approval" && item.id === entryId && item.runId === pending.runId && item.needId === pending.needId
    )
    return entry ?? (pending.planReview && pending.id === entryId ? pending : null)
  }

  async function handleResolveApproval(entryId: string, approved: boolean, feedback?: string) {
    if (!accessToken) return
    const entry = currentApproval(entryId)
    if (!entry?.runId || (approved && entry.pluginInstall === null)) return
    const targetConversationId = currentConversationIdRef.current
    if (!targetConversationId) return
    const generation = ++humanInputSubmissionGenerationRef.current
    const viewGeneration = sendViewRef.current.generation
    const isCurrentSubmission = () => currentConversationIdRef.current === targetConversationId &&
      humanInputSubmissionGenerationRef.current === generation && sendViewRef.current.generation === viewGeneration

    updateApprovalEntry(entry, (current) => ({
      ...current,
      status: approved ? "approving" : "rejecting",
      error: null,
    }))

    try {
      if (entry.approvalId) {
        if (approved) await approveSandboxApproval(accessToken, null, {approval_id:entry.approvalId})
        else await rejectSandboxApproval(accessToken, null, {approval_id:entry.approvalId})
      }
      const resumed = await resumeRunWithApproval(
        accessToken,
        null,
        {
          run_id: entry.runId,
          session_key: entry.sessionKey,
          need_id: entry.needId,
          approved,
          plan_feedback: !approved && entry.planReview ? feedback ?? "" : undefined,
        }
      )
      if (resumed.run_id !== entry.runId || resumed.need_id !== entry.needId || resumed.conversation_id !== targetConversationId) {
        throw new Error(i18n.t("chat.gateway.approvalFailed"))
      }
      if (isCurrentSubmission()) {
        updateApprovalEntry(entry, current => ({...current,status:approved ? "approved" : "rejected",error:null}))
        applyResumeResponse(resumed, targetConversationId)
        if (entry.planReview) planning.refresh()
      }
      else void refreshConversations().catch(() => {})
    } catch (approvalError) {
      if (!isCurrentSubmission()) return
      const message = reportChatError(
        approvalError,
        i18n.t("chat.gateway.approvalFailed"),
        i18n.t("chat.gateway.approvalFailed"),
        { toast: false }
      )
      updateApprovalEntry(entry, (current) => ({
        ...current,
        status: "error",
        error: message,
      }))
    }
  }

  async function handleDismissPlan(entryId: string) {
    const conversation = currentConversationIdRef.current
    const entry = currentApproval(entryId)
    if (!conversation || !accessToken || !currentSessionId || !entry?.planReview) return
    const owns = captureGoalSelection()
    updateApprovalEntry(entry, current => ({ ...current, status: "rejecting", error: null }))
    try {
      await dismissPlanReview(accessToken, currentSessionId, conversation, entry.planReview.id)
      if (!owns()) return
      updateApprovalEntry(entry, current => ({ ...current, status: "dismissed", error: null }))
      planning.refresh()
      void refreshConversations().catch(() => {})
    } catch (error) {
      if (!owns()) return
      const message = reportChatError(error, i18n.t("chat.gateway.approvalFailed"), i18n.t("chat.gateway.approvalFailed"), { toast: false })
      updateApprovalEntry(entry, current => ({ ...current, status: "error", error: message }))
    }
  }

  async function handleSubmitUserInput(response: AgentUserInputResponse) {
    if (!accessToken) {
      throw new Error(i18n.t("chat.agent.answerSubmitFailed"))
    }

    if (
      !selectedPendingUserInput ||
      selectedPendingUserInput.runId !== response.runId ||
      selectedPendingUserInput.needId !== response.needId
    ) {
      throw new Error(i18n.t("chat.agent.answerSubmitFailed"))
    }

    const pendingTool = findToolInEntries(entries, response.toolId, response.runId)
    if (!pendingTool || (!pendingTool.runId && !pendingTool.sessionKey)) {
      throw new Error(i18n.t("chat.agent.answerSubmitFailed"))
    }

    const targetConversationId = currentConversationIdRef.current
    if (!targetConversationId) {
      throw new Error(i18n.t("chat.agent.answerSubmitFailed"))
    }
    const view = { ...sendViewRef.current }
    const generation = ++humanInputSubmissionGenerationRef.current
    assistantEntryIdRef.current = null
    const isCurrentSubmission = () =>
      sendViewRef.current.session === view.session &&
      sendViewRef.current.generation === view.generation &&
      currentConversationIdRef.current === targetConversationId &&
      humanInputSubmissionGenerationRef.current === generation &&
      (!activeRunIdRef.current || activeRunIdRef.current === response.runId)


    try {
      const resumed = await resumeRunWithUserInput(
        accessToken,
        null,
        {
          run_id: pendingTool.runId,
          session_key: pendingTool.sessionKey,
          need_id: response.needId,
          input: response.input,
        }
      )
      if (!isCurrentSubmission()) {
        if (currentConversationIdRef.current === targetConversationId) {
          void syncLatestConversationMessagesPage(targetConversationId).catch(() => {})
        }
        void refreshConversations().catch(() => {})
        return
      }
      if (resumed.run_id !== response.runId || resumed.need_id !== response.needId ||
          resumed.conversation_id !== targetConversationId || !resumed.input_message) {
        throw new Error(i18n.t("chat.agent.answerSubmitFailed"))
      }
      applyResumeResponse(resumed, targetConversationId)
    } catch (submitError) {
      if (!isCurrentSubmission()) return
      // A lost acknowledgement can still have committed; recover the canonical tail.
      void syncLatestConversationMessagesPage(targetConversationId).catch(() => {})
      throw submitError
    }
  }

  function requireRequestIdSupport(title: string) {
    if (typeof globalThis.crypto?.randomUUID === "function") return true
    notify.error({
      title: i18n.t(title),
      description: i18n.t(window.isSecureContext ? "chat.gateway.unsupportedBrowser" : "chat.gateway.httpsRequired"),
      duration: 6000,
    })
    return false
  }

  function clearAdmittedDraft(submitted: PendingDraftAdmission) {
    composerDraft.identity.clearAdmission(submitted.payload.input_request_id, true)
    imageDraft.clear(submitted.imageItemIds)
  }

  // 普通输入始终交给后端裁决立即执行或入队；前端不再推断 run 是否活跃。
  async function sendContentToApi(
    content: string,
    mode?: "guided",
    imageItemIds: string[] = [],
    images: ImageReference[] = [],
    retry?: PendingDraftAdmission,
  ) {
    // Creation and cursor priming may finish after the user has edited the draft.
    const revision = draftIdentity.revision
    if (!accessToken || (!content.trim() && images.length === 0)) {
      return
    }
    if (savingPermissions || directoryBlocked(currentConversationIdRef.current) ||
        (!retry && (awaitingRuntimeSelection || missingDirectory || draftPermission.blocked))) return false
    if (!retry && !requireRequestIdSupport("chat.gateway.sendFailedTitle")) return false
    if (!retry && selectedModelProfileId && !isModelCatalogLoaded) {
      notify.error({ title: i18n.t("chat.gateway.sendFailedTitle"), description: i18n.t(modelCatalog.error ? "chat.composer.modelCatalogFailed" : "chat.composer.catalogLoading") })
      return false
    }
    if (!retry && selectedModelProfileId && !modelProfiles.some(model => model.id === selectedModelProfileId)) {
      notify.error({ title: i18n.t("chat.gateway.sendFailedTitle"), description: i18n.t("interaction.unavailableModel") })
      return false
    }
    if (!retry && selectedReasoningEffort && !modelProfiles.find(model => model.id === selectedModelProfileId)?.reasoning?.efforts.includes(selectedReasoningEffort)) {
      notify.error({ title: i18n.t("chat.gateway.sendFailedTitle"), description: i18n.t("chat.composer.reasoningEffortUnavailable") })
      return false
    }
    if (!retry && selectedSandboxEnvironmentId && !isSandboxCatalogLoaded) {
      notify.error({ title: i18n.t("chat.gateway.sendFailedTitle"), description: i18n.t(sandboxCatalog.error ? "chat.composer.sandboxCatalogFailed" : "chat.composer.catalogLoading") })
      return false
    }
    if (!retry && selectedSandboxEnvironmentId && !selectedMachine) {
      notify.error({ title: i18n.t("chat.gateway.sendFailedTitle"), description: i18n.t("interaction.unavailableEnvironment") })
      return false
    }
    const machineRequirement = retry ? null : machineReferenceRequirement(content, selectedSandboxEnvironmentId)
    if (machineRequirement === "mismatch" || (machineRequirement === "required" && selectedMachine?.availability !== "ready")) {
      notify.error({ title: i18n.t("chat.gateway.sendFailedTitle"), description: i18n.t("sandboxMachine.needsMachine") })
      return false
    }
    const submissionModelProfileId = resolveConfirmedComposerModelProfileId(
      selectedModelProfileId,
      isModelCatalogLoaded,
      modelProfiles.map((profile) => profile.id)
    )
    const submissionRuntimeSelection = {
      modelProfileId: submissionModelProfileId,
      reasoningEffort: selectedReasoningEffort,
      sandboxEnvironmentId: selectedSandboxEnvironmentId,
    }
    const sandboxPayload = selectedSandboxEnvironmentId
      ? { environment_id: selectedSandboxEnvironmentId, required: machineRequirement === "required" }
      : { environment_id: undefined }
    const submissionConversationId =
      currentConversationIdRef.current ?? currentConversationId
    const submissionCapabilityRevision = capabilityExposureSaveRevisionRef.current
    const submissionCapabilityExposure = capabilityExposureForSubmission(
      capabilityExposureSelectionRef.current,
      submissionConversationId,
      hydratedConversationIdRef.current
    )
    const iterationRequestedForSubmission = iterationRequest(submissionConversationId)
    const submissionAgentEvolutionWorkspaceId =
      undefined
    const submissionRuntimeOverrides = {
      workspace: { mode: "disabled" as const },
      reasoning_effort: submissionRuntimeSelection.reasoningEffort,
    }

    if (mode === "guided") {
      const targetConversationId = submissionConversationId
      if (!targetConversationId) {
        return
      }

      const guidedGeneration = humanInputSubmissionGenerationRef.current
      const guidedView = { ...sendViewRef.current }
      const ownsGuidedSession = () => sendViewRef.current.session === guidedView.session
      const isCurrentGuidedSubmission = () => ownsGuidedSession() && sendViewRef.current.generation === guidedView.generation && currentConversationIdRef.current === targetConversationId && humanInputSubmissionGenerationRef.current === guidedGeneration
      let guidedAccepted = false
      const inputRequestId = crypto.randomUUID()
      const optimisticId = createMessageId("guided")
      beginGuidedUserTurn(content, optimisticId, inputRequestId)
      try {
        await streamConversationSend(
          accessToken,
          {
            conversation_id: targetConversationId,
            input_request_id: inputRequestId,
            content,
            images,
            stream: false,
            channel: "web",
            input_mode: mode,
            model_profile_id: submissionModelProfileId || undefined,
            sandbox: sandboxPayload,
            agent_iteration_requested: iterationRequestedForSubmission,
            runtime_overrides: submissionRuntimeOverrides,
            capability_exposure: submissionCapabilityExposure,
          },
          {
            onEnvelope: (envelope) => {
              if (envelope.type !== "receipt" || envelope.conversation_id !== targetConversationId || envelope.input_request_id !== inputRequestId) {
                throw new Error("Invalid conversation input receipt")
              }
              guidedAccepted = true
              if (!ownsGuidedSession()) return
              runtimeStoreRef.current.dispatch(targetConversationId, { type: "admission-snapshot", admission: envelope.admission ?? null })
              void refreshConversations().catch(() => {})
              if (!isCurrentGuidedSubmission()) {
                removeGuidedOptimisticEntry(targetConversationId, optimisticId)
                return
              }
              pendingInputRequestRef.current += 1
              if (envelope.status === "guided_injected") {
                setEntries((current) => reduceCurrentTimeline(current, { type: "input-receipt", optimisticId, messageId: envelope.message_id }))
              } else {
                setEntries((current) => current.filter((entry) => entry.id !== optimisticId))
                applyInputReceipt(envelope, content, images)
              }
              void Promise.all([
                refreshPendingInputsForConversation(targetConversationId),
                syncLatestConversationMessagesPage(targetConversationId, null, "fresh"),
              ]).catch(() => {})
            },
          }
        )
        // Guided input belongs to the existing run; it does not commit next-send preferences.
        if (!guidedAccepted) throw new Error("Missing conversation input receipt")
        return true
      } catch (enqueueError) {
        if (guidedAccepted) return true
        if (!isCurrentGuidedSubmission()) {
          removeGuidedOptimisticEntry(targetConversationId, optimisticId)
          return false
        }
        setEntries((current) => current.filter((entry) => entry.id !== optimisticId))
        reportChatError(
          enqueueError,
          i18n.t("chat.gateway.sendFailed"),
          i18n.t("chat.gateway.sendFailedTitle"),
          { format: formatSendErrorMessage }
        )
        return false
      }
    }

    if (pendingSubmissionRef.current?.generation === sendViewRef.current.generation) return false
    if (!retry && composerDraft.identity.getPendingAdmission()) return false
    const releaseDraft = submissionConversationId || retry ? undefined : composerDraft.identity.acquireSubmission()
    if (releaseDraft === null) return false
    const controller = new AbortController()
    const submission = { generation: sendViewRef.current.generation }
    pendingSubmissionRef.current = submission
    const releaseSubmission = () => {
      releaseDraft?.()
      if (pendingSubmissionRef.current !== submission) return
      pendingSubmissionRef.current = null
      setIsSubmittingInput(false)
    }
    let ownsNavigation = captureConversationNavigation()
    const submissionOwner = { session: currentSessionId, workspace: attachmentWorkspace?.id }
    let submissionViewGeneration = sendViewRef.current.generation
    let submissionSelectionVersion = getConversationSelectionIdentity().version
    const submissionLifecycle = submissionLifecycleRef.current
    const submissionPreferenceRevision = runtimePreferenceRevisionRef.current
    const ownsSession = () => getConversationSelectionIdentity().sessionId === submissionOwner.session
    const isCurrentSubmission = () => ownsSession() && ownsNavigation()
      && submissionLifecycleRef.current === submissionLifecycle
      && getConversationSelectionIdentity().version === submissionSelectionVersion
      && sendViewRef.current.workspace === submissionOwner.workspace
      && sendViewRef.current.generation === submissionViewGeneration
    const canUpdateRecentSelection = () => !presetDraft && isCurrentSubmission()
      && runtimePreferenceRevisionRef.current === submissionPreferenceRevision
    setIsSubmittingInput(true)

    const resourceDraft: { draft?: string } = {}
    if (!submissionConversationId) window.dispatchEvent(new CustomEvent("ineffable:draft:capture", { detail: resourceDraft }))
    if (retry && (composerDraft.identity.getPendingAdmission() !== retry ||
        (submissionConversationId && retry.payload.conversation_id !== submissionConversationId))) {
      releaseSubmission()
      return false
    }
    let targetConversationId = retry?.payload.conversation_id ?? submissionConversationId
    let reservation: typeof reservedDraft.current = null
    if (!targetConversationId) {
      const key = JSON.stringify([currentSessionId, newDraftIdentity])
      if (reservedDraft.current?.key !== key) {
        const workingDirectoryId = draftDirectory?.id
        setDraftWorkingDirectory({
          sessionId: submissionOwner.session,
          draftGeneration: newDraftIdentity,
          directoryId: workingDirectoryId ?? null,
          sandboxOverride: activeDraft?.sandboxOverride ?? null,
          locked: true,
        })
        reservedDraft.current = {
          key,
          conversation: createConversation(buildConversationTitle(content), { select: false, workingDirectoryId, ...draftPermission.create }),
        }
      }
      reservation = reservedDraft.current
      try {
        const created = await reservation.conversation
        if (!ownsSession()) { releaseSubmission(); return false }
        runDraft.bindReservation(reservation, created.id)
        targetConversationId = created.id
      } catch (createError) {
        const conflict = draftPermission.create.permissionDefault && normalizeAppError(createError).status === 409
        if (conflict && isCurrentSubmission()) void reloadDraftPreferences()
        if (reservedDraft.current === reservation) {
          reservedDraft.current = null
          setDraftWorkingDirectory(current => current?.sessionId === submissionOwner.session &&
            current.draftGeneration === newDraftIdentity ? { ...current, locked: false } : current)
        }
        releaseSubmission()
        if (!isCurrentSubmission()) return false
        reportChatError(
          conflict ? new Error(i18n.t("chat.header.preferencesChanged")) : createError,
          i18n.t("chat.gateway.initFailed"),
          i18n.t("chat.gateway.initFailedTitle")
        )
        return false
      }
    }

    try {
      await primeConversationCursor(targetConversationId)
    } catch (primeError) {
      releaseSubmission()
      if (!isCurrentSubmission()) return false
      reportChatError(
        primeError,
        i18n.t("chat.gateway.initFailed"),
        i18n.t("chat.gateway.initFailedTitle")
      )
      reconcileAgentIterationHandoff(
        targetConversationId,
        submissionAgentEvolutionWorkspaceId
      )
      return false
    }

    if (!ownsSession() || directoryBlocked(targetConversationId)) { releaseSubmission(); return false }
    const payload: SubmittedDraftInput = retry?.payload ?? {
      conversation_id: targetConversationId,
      input_request_id: crypto.randomUUID(),
      content,
      images,
      stream: true,
      channel: "web",
      model_profile_id: submissionModelProfileId || undefined,
      sandbox: sandboxPayload,
      agent_iteration_requested: iterationRequestedForSubmission,
      runtime_overrides: submissionRuntimeOverrides,
      capability_exposure: submissionCapabilityExposure,
    }
    const submitted = retry ?? { payload, revision, imageItemIds }
    const inputRequestId = payload.input_request_id
    let accepted = false
    const handoffCreatedConversation = () => {
      if (!submissionConversationId && ownsSession()) {
        if (!reservation || reservedDraft.current === reservation) {
          reservedDraft.current = null
          runDraft.update(null)
        }
        if (resourceDraft.draft) window.dispatchEvent(new CustomEvent("ineffable:draft:accepted", {
          detail: { sessionId: submissionOwner.session, conversationId: targetConversationId, draft: resourceDraft.draft },
        }))
        // The hook captures the submitted draft object, never the newer draft.
        composerDraft.moveTo(targetConversationId)
        fileUploads.moveTo(`${submissionOwner.session}:${targetConversationId}:${attachmentWorkspace?.id}`, targetConversationId)
        imageDraft.moveTo(`${submissionOwner.session}:${targetConversationId}:${submissionOwner.workspace}`)
        if (isCurrentSubmission()) {
          // Preserve only this still-owned draft's DOM during canonical creation.
          // Menus keep the actual conversation scope; other selections still rekey.
          setComposerDomHandoff({ conversationId: targetConversationId, identity: newDraftIdentity })
          skipNextConversationSyncRef.current = targetConversationId
          clearConversation()
          setIsSubmittingInput(true)
          if (!retry && iterationRequestedForSubmission !== undefined) {
            const handoffTargetKey = agentNodeManagementTargetKey(
              targetConversationId,
              submissionAgentEvolutionWorkspaceId
            )
            pendingAgentIterationHandoffsRef.current.set(handoffTargetKey, {
              requested: iterationRequestedForSubmission,
            })
            setAgentIterationConversationId(targetConversationId)
            setAgentIterationRequestedState(iterationRequestedForSubmission)
            setIsAgentIterationResolved(true)
            setIsAgentIterationLoading(true)
          }
          selectConversationTarget(targetConversationId, true)
          ownsNavigation = captureConversationNavigation()
          submissionViewGeneration = sendViewRef.current.generation
          submissionSelectionVersion = getConversationSelectionIdentity().version
          setIsSubmittingInput(true)
        }
      }
    }
    const acceptSubmission = (canonicalSeq?: number) => {
      if (accepted) return
      accepted = true
      clearAdmittedDraft(submitted)
      handoffCreatedConversation()
      releaseSubmission()
      if (!retry && ownsSession() && typeof window !== "undefined") {
        commitAcceptedComposerRuntimeSelection(
          window.localStorage,
          targetConversationId,
          submissionRuntimeSelection,
          { updateRecent: canUpdateRecentSelection(), canonicalSeq }
        )
      }
      if (!isCurrentSubmission() || retry) return
      // Ordinary send persists this selection before acknowledging admission.
      // A newly created conversation skips initial history hydration; its ACK
      // must still establish a rollback baseline for later preference saves.
      if (submissionCapabilityExposure &&
        capabilityExposureConfirmedRevisionRef.current <= submissionCapabilityRevision) {
        const previousConfirmed = capabilityExposureConfirmedRef.current
        capabilityExposureConfirmedRef.current = submissionCapabilityExposure
        capabilityExposureConfirmedRevisionRef.current = submissionCapabilityRevision
        if (capabilityExposureSaveRevisionRef.current === submissionCapabilityRevision ||
          (!capabilityExposurePendingSavesRef.current.get(submissionViewGeneration) &&
            capabilityExposureSelectionRef.current === previousConfirmed)) {
          capabilityExposureSelectionRef.current = submissionCapabilityExposure
          setCapabilityExposureSelection(submissionCapabilityExposure)
        }
      }
      reconcileAgentIterationHandoff(
        targetConversationId,
        submissionAgentEvolutionWorkspaceId
      )
    }

    try {
      if (retry) {
        // The first POST can still be waiting for its receipt after navigation.
        // Consult durable progress before replaying the frozen input.
        const ownsRetry = () => isCurrentSubmission() && composerDraft.identity.getPendingAdmission() === retry
        if (!ownsRetry()) return false
        if (await recoverDraftAdmission(controller.signal, ownsRetry)) return true
        if (!ownsRetry()) return false
        // Checking a receipt has no side effects. Replaying a missing one
        // requires a verified display of the current permission for this target.
        if (selectedSandboxEnvironmentId && !selectedMachine) {
          void refreshSandboxOptions()
          notify.error({ title: i18n.t(isSandboxCatalogLoaded ? "interaction.unavailableEnvironment" : "chat.composer.sandboxUnconfirmed") })
          return false
        }
        const verified = await draftPermission.verifyRetry(targetConversationId)
        if (!ownsRetry()) return false
        if (!verified) {
          notify.error({ title: i18n.t("toolPermissions.unconfirmed") })
          return false
        }
      } else {
        composerDraft.identity.beginAdmission(submitted)
        // From here the draft owns a frozen request ID. After navigation it
        // can reconcile that input even while the original HTTP call is held.
        releaseDraft?.()
      }
      await streamConversationSend(
        accessToken,
        payload,
        {
          signal: controller.signal,
          expectedSessionId: submissionOwner.session ?? undefined,
          onEnvelope: (envelope) => {
            if (envelope.type !== "receipt" || envelope.conversation_id !== targetConversationId || envelope.input_request_id !== inputRequestId) {
              throw new Error("Invalid conversation input receipt")
            }
            // A retry may have the same frozen request in flight. Only the
            // response still owning that input may promote the draft or project
            // its receipt. The other HTTP call has also succeeded.
            if (accepted || !ownsSession() || composerDraft.identity.getPendingAdmission() !== submitted) {
              accepted = true
              return
            }
            runtimeStoreRef.current.dispatch(targetConversationId, {
              type: "admission-snapshot", admission: envelope.admission ?? null,
            })
            acceptSubmission(envelope.canonical_seq ?? undefined)
            if (ownsSession()) void refreshConversations().catch(() => {})
            if (!isCurrentSubmission()) return
            pendingInputRequestRef.current += 1
            applyInputReceipt(envelope, content, images)
            void Promise.all([
              refreshPendingInputsForConversation(targetConversationId),
              // The ACK is newer than a history read started before the send.
              // Publish the existing freshness barrier before any old page lands.
              syncLatestConversationMessagesPage(targetConversationId, null, "fresh"),
            ]).catch(() => {})
          },
        }
      )
      if (!accepted) throw new Error("Missing conversation input receipt")
      return true
    } catch (sendError) {
      // Once acknowledged, observation errors cannot undo admission or resend it.
      if (accepted) return true
      if (composerDraft.identity.getPendingAdmission() !== submitted) return false
      const { status, cause } = normalizeAppError(sendError)
      // Gateway rejects this specific condition before persisting the input.
      // Other 5xx replies still require receipt reconciliation with the same ID.
      const machineRejected = status === 503 && typeof cause === "object" && cause !== null &&
        "reason" in cause && cause.reason === "selected_sandbox_not_ready"
      const rejected = machineRejected || (status != null && status >= 400 && status < 500 && status !== 408)
      if (rejected && !retry) composerDraft.identity.clearAdmission(inputRequestId)
      if (!isCurrentSubmission()) return false
      if (!controller.signal.aborted && (!rejected || retry)) {
        if (await recoverDraftAdmission(controller.signal)) return true
        if (!isCurrentSubmission()) return false
        if (retry && rejected) composerDraft.identity.clearAdmission(inputRequestId)
        if (!rejected) {
          notify.warning({
            title: i18n.t("chat.gateway.sendReceiptUnknown"),
            description: i18n.t("chat.gateway.retryPendingInput"),
          })
          return false
        }
      }
      reconcileAgentIterationHandoff(targetConversationId, submissionAgentEvolutionWorkspaceId)
      if (machineRejected) void refreshSandboxOptions()
      if (!controller.signal.aborted) reportChatError(
        sendError,
        i18n.t("chat.gateway.sendFailed"),
        i18n.t("chat.gateway.sendFailedTitle"),
        { format: machineRejected ? () => i18n.t("sandboxMachine.needsMachine") : formatSendErrorMessage }
      )
      return false
    } finally {
      releaseSubmission()
    }
  }

  function captureGoalSelection() {
    const selection = getConversationSelectionIdentity()
    const conversation = currentConversationId
    const ownsNavigation = captureConversationNavigation()
    return () => {
      const current = getConversationSelectionIdentity()
      return ownsNavigation() && currentConversationIdRef.current === conversation &&
        current.sessionId === selection.sessionId && current.version === selection.version
    }
  }

  function goalRuntime(): GoalRuntime {
    if (directoryBlocked(currentConversationIdRef.current)) throw new Error(i18n.t("sidebarDirectory.unconfirmed"))
    if (missingDirectory) throw new Error(i18n.t("sidebarDirectory.missing"))
    if (savingPermissions) throw new Error(i18n.t("toolPermissions.saving"))
    if (draftPermission.blocked) throw new Error(i18n.t("toolPermissions.unconfirmed"))
    if (awaitingRuntimeSelection) throw new Error(i18n.t("chat.composer.conversationRuntimeUnconfirmed"))
    const modelId = resolveConfirmedComposerModelProfileId(
      selectedModelProfileId, isModelCatalogLoaded, modelProfiles.map(profile => profile.id),
    )
    if (selectedModelProfileId && !modelId) throw new Error(i18n.t("interaction.unavailableModel"))
    if (selectedSandboxEnvironmentId && selectedMachine?.availability !== "ready") {
      throw new Error(i18n.t(selectedMachine ? "sandboxMachine.goalNeedsMachine" : "interaction.unavailableEnvironment"))
    }
    return {
      model_profile_id: modelId || undefined,
      runtime_overrides: { workspace: { mode: "disabled" }, reasoning_effort: selectedReasoningEffort },
      sandbox: { environment_id: selectedSandboxEnvironmentId || undefined },
      agent_iteration_requested: iterationRequest(currentConversationId),
      capability_exposure: capabilityExposureForSubmission(
        capabilityExposureSelectionRef.current, currentConversationId, hydratedConversationIdRef.current,
      ),
    }
  }

  async function reserveGoalConversation(objective: string) {
    if (draftPermission.blocked) throw new Error(i18n.t("toolPermissions.unconfirmed"))
    const current = captureGoalSelection()
    const sessionId = currentSessionId
    const resourceDraft: { draft?: string } = {}
    window.dispatchEvent(new CustomEvent("ineffable:draft:capture", { detail: resourceDraft }))
    const key = JSON.stringify([sessionId, newDraftIdentity])
    if (reservedDraft.current?.key !== key) {
      const workingDirectoryId = draftDirectory?.id
      setDraftWorkingDirectory({
        sessionId,
        draftGeneration: newDraftIdentity,
        directoryId: workingDirectoryId ?? null,
        sandboxOverride: activeDraft?.sandboxOverride ?? null,
        locked: true,
      })
      reservedDraft.current = {
        key,
        conversation: createConversation(buildConversationTitle(objective), { select: false, workingDirectoryId, ...draftPermission.create }),
      }
    }
    const reservation = reservedDraft.current
    let id: string
    try {
      id = (await reservation.conversation).id
      runDraft.bindReservation(reservation, id)
    } catch (error) {
      if (reservedDraft.current === reservation) {
        reservedDraft.current = null
        setDraftWorkingDirectory(current => current?.sessionId === sessionId &&
          current.draftGeneration === newDraftIdentity ? { ...current, locked: false } : current)
      }
      if (draftPermission.create.permissionDefault && normalizeAppError(error).status === 409 && current()) {
        void reloadDraftPreferences()
        throw new Error(i18n.t("chat.header.preferencesChanged"))
      }
      throw error
    }
    return { id, select: () => {
      if (!current()) return
      if (reservedDraft.current === reservation) {
        reservedDraft.current = null
        runDraft.update(null)
      }
      if (resourceDraft.draft) window.dispatchEvent(new CustomEvent("ineffable:draft:accepted", {
        detail: { sessionId, conversationId: id, draft: resourceDraft.draft },
      }))
      composerDraft.moveTo(id)
      fileUploads.moveTo(`${sessionId}:${id}:${attachmentWorkspace?.id}`, id)
      imageDraft.moveTo(`${sessionId}:${id}:${attachmentWorkspace?.id}`)
      selectConversationTarget(id, true)
    } }
  }

  async function changePlanMode(active: boolean) {
    if (!accessToken || !currentSessionId || isSubmittingInput || planSelectionBusy.current) return false
    if (!active && !currentConversationId) return true
    const owns = captureGoalSelection()
    planSelectionBusy.current = true
    try {
      const reserved = !currentConversationId ? await reserveGoalConversation(i18n.t("planning.mode")) : null
      const id = currentConversationId ?? reserved?.id
      if (!id || !owns()) return false
      await selectPlanMode(accessToken, currentSessionId, id, active)
      if (!owns()) return false
      reserved?.select()
      planning.refresh()
      return true
    } catch (error) {
      if (owns()) reportChatError(error, i18n.t("planning.modeFailed"), i18n.t("planning.modeFailed"))
      return false
    } finally {
      planSelectionBusy.current = false
    }
  }

  async function recoverDraftAdmission(signal?: AbortSignal, stillCurrent?: () => boolean): Promise<boolean> {
    const draft = composerDraft.identity
    const receipt = draft.getPendingAdmission()
    if (!accessToken || !currentSessionId || !receipt) return false
    const { conversation_id: conversation, input_request_id: request } = receipt.payload
    if (currentConversationId && currentConversationId !== conversation) return false
    const session = currentSessionId
    const selection = getConversationSelectionIdentity()
    const navigation = captureConversationNavigation()
    const owns = () => !signal?.aborted && navigation() && (stillCurrent?.() ?? true) &&
      getConversationSelectionIdentity().version === selection.version &&
      getConversationSelectionIdentity().sessionId === session &&
      draft.getPendingAdmission() === receipt
    const options = { expectedSessionId: session, signal }
    try {
      const waiting = await getPendingInputs(accessToken, conversation, [], options)
      if (!owns()) return false
      const ids = waiting.pending_inputs.slice(0, 128).map(item => item.message_id)
      const pending = ids.length ? await getPendingInputs(accessToken, conversation, ids, options) : null
      if (!owns()) return false
      const found = pending?.input_progress?.some(value => {
        const fact = parseInputProgress(value)
        return fact?.conversation_id === conversation && fact.input_request_id === request
      })
      if (!found) {
        const history = await getConversationMessages(accessToken, conversation, { ...options, limit: 20 })
        if (!owns()) return false
        if (!history.messages.some(message => message.conversation_id === conversation &&
            message.role === "user" && message.metadata_json?.input_request_id === request)) {
          return false
        }
      }
      clearAdmittedDraft(receipt)
      if (!currentConversationId) {
        if (reservedDraft.current?.key === JSON.stringify([session, newDraftIdentity])) {
          reservedDraft.current = null
        }
        runDraft.update(null)
        const resource: { draft?: string } = {}
        window.dispatchEvent(new CustomEvent("ineffable:draft:capture", { detail: resource }))
        if (resource.draft) window.dispatchEvent(new CustomEvent("ineffable:draft:accepted", {
          detail: { sessionId: session, conversationId: conversation, draft: resource.draft },
        }))
        draft.moveTo(conversation)
        fileUploads.moveTo(`${session}:${conversation}:${attachmentWorkspace?.id}`, conversation)
        imageDraft.moveTo(`${session}:${conversation}:${attachmentWorkspace?.id}`)
        selectConversationTarget(conversation, true)
      } else {
        void Promise.all([
          refreshPendingInputsForConversation(conversation),
          syncLatestConversationMessagesPage(conversation, null, "fresh"),
        ]).catch(() => {})
      }
      return true
    } catch (cause) {
      if (!owns()) return false
      const { status } = normalizeAppError(cause)
      if (status === 403 || status === 404 || status === 410) draft.clearAdmission(request)
      return false
    }
  }

  const recoverRestoredAdmission = React.useEffectEvent(recoverDraftAdmission)
  const restoredAdmission = composerDraft.identity.restoredAdmission
  React.useEffect(() => {
    if (!accessToken || !currentSessionId || !restoredAdmission) return
    const controller = new AbortController()
    void recoverRestoredAdmission(controller.signal)
    return () => controller.abort()
  }, [accessToken, currentSessionId, restoredAdmission])

  async function handleRetryTurn(input: UserEntry) {
    const receipt = input.inputProgress
    const conversationId = currentConversationId
    if (!conversationId || !accessToken || receipt?.conversation_id !== conversationId ||
        receipt.run_state !== "failed" || !receipt.is_run_trigger || !receipt.can_retry_input) return
    const view = { ...sendViewRef.current }
    const selection = getConversationSelectionIdentity()
    const preference = runtimePreferenceRevisionRef.current
    const before = runtimeStoreRef.current.get(conversationId)
    const revision = draftIdentity.revision
    const blocked = () => {
      const pending = pendingInputProjectionRef.current
      return isSubmittingInput || pendingSubmissionRef.current?.generation === view.generation ||
        draftIdentity.getPendingAdmission() || draftIdentity.getText() || !fileUploads.empty() ||
        imageDraft.items.length || preInputQueue.length ||
        (pending?.conversationId === conversationId && pending.inputs.some(item => !item.cancelled))
    }
    if (blocked()) {
      notify.error({ title: i18n.t("chat.turnState.retryBlocked") })
      return
    }
    if (!await confirm({
      title: i18n.t("chat.turnState.retryTitle"),
      description: i18n.t("chat.turnState.retryHint"),
      confirmLabel: i18n.t("chat.turnState.retry"),
    })) return
    const now = runtimeStoreRef.current.get(conversationId)
    const selected = getConversationSelectionIdentity()
    if (selected.version !== selection.version || selected.sessionId !== selection.sessionId ||
        view.generation !== sendViewRef.current.generation || view.session !== sendViewRef.current.session ||
        currentConversationIdRef.current !== conversationId || preference !== runtimePreferenceRevisionRef.current ||
        now.runId !== before.runId || now.executionEpoch !== before.executionEpoch ||
        now.lifecycle !== before.lifecycle || hasUnsettledConversationInput(now.admission) ||
        ["running", "awaiting_human", "suspended"].includes(now.lifecycle)) return
    if (draftIdentity.revision !== revision || blocked()) {
      notify.error({ title: i18n.t("chat.turnState.retryBlocked") })
      return
    }
    const original = entriesRef.current.find((row): row is UserEntry => row.role === "user" &&
      row.inputProgress?.message_id === receipt.message_id && row.inputProgress.run_id === receipt.run_id &&
      row.inputProgress.execution_epoch === receipt.execution_epoch && row.inputProgress.is_run_trigger === true &&
      row.inputProgress.can_retry_input === true && row.inputProgress.run_state === "failed" && row.inputProgress.phase === "accepted" && row.content === input.content)
    if (!original) return
    if (original.images?.length && !modelProfiles.find(model => model.id === selectedModelProfileId)?.supports_vision && !auxiliaryVisionAvailable) {
      notify.error({ title: i18n.t("chat.gateway.sendFailedTitle"), description: i18n.t("images.visionRequired") })
      return
    }
    // A failed, accepted turn is a new user request, never an admission replay.
    await sendContentToApi(original.content, undefined, [], original.images ?? [])
  }

  async function handleSend() {
    if (isSubmittingInput || savingPermissions || directoryBlocked(currentConversationIdRef.current)) return
    const retry = composerDraft.identity.getPendingAdmission()
    if (retry) {
      await sendContentToApi(retry.payload.content, undefined, retry.imageItemIds, retry.payload.images ?? [], retry)
      return
    }
    if (missingDirectory || !fileUploads.empty()) return
    const content = quotePrompt(draftIdentity.getText())
    const revision = draftIdentity.revision
    if (/^\/plan(?:\s|$)/.test(content)) {
      const draft = splitChatInput(content, i18n.t("chat.composer.skillReference"))
      const command = draft.text.trim()
      const hasAttachments = imageDraft.items.length > 0 || draft.fileReferences.length > 0 || draft.skillReferences.length > 0
      const off = /^\/plan\s+off$/.test(command)
      if (off && hasAttachments) {
        notify.error({ title: i18n.t("planning.exitWithAttachments") })
        return
      }
      if (off || (command === "/plan" && !hasAttachments)) {
        if (await changePlanMode(!off)) composerDraft.clearSubmitted(revision)
        return
      }
    }
    if (GOAL_COMMAND_PREFIX.test(content)) {
      const draft = splitChatInput(content, i18n.t("chat.composer.skillReference"))
      const goalCommand = readGoalCommand(draft.text)
      if (goalCommand) {
        if ((currentConversationId || goalCommand.action !== "show") && !requireRequestIdSupport("goal.updateFailed")) return
        const carriesObjective = goalCommand.action === "start" || goalCommand.action === "edit"
        const imageIds = imageDraft.items.map(item => item.id)
        if (imageIds.length && !imageDraft.ready) return
        if (!carriesObjective && (imageIds.length || draft.fileReferences.length || draft.skillReferences.length)) {
          notify.error({ title: i18n.t("goal.withAttachments") })
          return
        }
        const submittedCommand = carriesObjective ? readGoalCommand(joinChatInput(draft)) ?? goalCommand : goalCommand
        void goalControls.current?.command(submittedCommand, {
          draft: composerDraft.identity,
          revision,
          images: imageDraft.images,
          onAccepted: () => {
            composerDraft.clearSubmitted(revision)
            imageDraft.clear(imageIds)
          },
        })
        return
      }
    }
    if ((!content && imageDraft.images.length === 0) || !imageDraft.ready || !accessToken || isSubmittingInput) {
      return
    }

    const submittedImages = imageDraft.images
    const submittedImageIds = imageDraft.items.map((item) => item.id)
    if (submittedImages.length && !modelProfiles.find((model) => model.id === selectedModelProfileId)?.supports_vision && !auxiliaryVisionAvailable) { notify.error({ title: i18n.t("chat.gateway.sendFailedTitle"), description: i18n.t("images.visionRequired") }); return }
    await sendContentToApi(content, undefined, submittedImageIds, submittedImages)
  }

  const directoryLocked = savingPermissions || isSubmittingInput || !!composerDraft.pending ||
    !!activeDraft?.locked || (!!currentConversationId && !conversationIdle)

  function handleDirectoryChoice(value: string) {
    if (directoryLocked) return
    if (value === "__browse__") {
      setDirectoryBrowser(directoryScope)
      return
    }
    const directory = workingDirectories.find(item => item.id === value)
    if (!value || directory) void changeDirectory(directory, false)
  }

  async function changeDirectory(candidate: Parameters<typeof registerDirectory>[0] | undefined, browsing: boolean, verify = false) {
    const active = captureDirectory()
    const navigation = captureConversationNavigation()
    const revision = runtimePreferenceRevisionRef.current
    const owns = () => {
      const selection = getConversationSelectionIdentity()
      return active() && navigation() && revision === runtimePreferenceRevisionRef.current && selection.sessionId === currentSessionId && selection.version === imageReferenceSelectionVersion &&
        currentConversationIdRef.current === currentConversationId &&
        pendingSubmissionRef.current?.generation !== sendViewRef.current.generation
    }
    if (!accessToken || !currentSessionId || !owns() || (verify ? !directoryUnconfirmed || savingDirectory : directoryLocked)) return
    let committing = false
    const switchEnvironment = candidate && candidate.environment_id !== selectedSandboxEnvironmentId
    setDirectoryWrites(previous => new Set(previous).add(directoryOwner))
    try {
      // Read back an uncertain write even if its machine disappeared. Reviewing a
      // directory move must not be conditional on accepting a machine change.
      if (verify && currentConversationId) {
        await updateSidebar(currentConversationId, { action: "verify_move" })
        if (!owns()) return
      }
      if (candidate && switchEnvironment && (currentConversationId || selectedSandboxEnvironmentId || draftPermission.preview)) {
        const machine = sandboxOptions.find(option => option.environmentId === candidate.environment_id)?.label
        if (!machine && !verify) throw new Error(i18n.t("sidebarDirectory.noMachine"))
        const accepted = !machine || await confirm({
          title: i18n.t("sidebarDirectory.switchMachine"),
          description: i18n.t("sidebarDirectory.switchHint", { directory: candidate.title, machine }),
          confirmLabel: i18n.t("sidebarDirectory.useMachine", { machine }),
        })
        if (!accepted || !owns()) return
      }
      let target = candidate && workingDirectories.find(item =>
        item.environment_id === candidate.environment_id && item.path === candidate.path)
      if (candidate && !target && !verify) {
        target = await registerDirectory(candidate)
        if (!owns()) return
      }
      if (currentConversationId) {
        if (!verify && (workingDirectoryId ?? null) !== (target?.id ?? null)) {
          committing = true
          if (browsing) setDirectoryBrowser(null)
          await updateSidebar(currentConversationId, { action: "move", working_directory_id: target?.id ?? null })
          if (!owns()) return
        }
        if (target && switchEnvironment && sandboxOptions.some(option => option.environmentId === target.environment_id)) {
          handleSandboxEnvironmentChange(target.environment_id)
        }
      } else {
        // Removing only the directory keeps the machine the user can see.
        const nextEnvironment = target?.environment_id ?? selectedSandboxEnvironmentId
        if (!target && draftDirectory && selectedSandboxEnvironmentId !== configuredSandboxEnvironmentId) {
          setConfiguredSandboxEnvironmentId(selectedSandboxEnvironmentId)
          runDraft.update({ sandbox: selectedSandboxEnvironmentId })
        }
        if (nextEnvironment !== selectedSandboxEnvironmentId) {
          runDraft.update({ sandboxPermission: undefined, followMachine: undefined })
        }
        setDraftWorkingDirectory(target ? {
          sessionId: currentSessionId, draftGeneration: newDraftIdentity,
          directoryId: target.id, sandboxOverride: null,
        } : null)
      }
      setDirectoryBrowser(null)
    } catch (error) {
      if (!owns()) return
      if (browsing && !committing) throw error
      notify.error({ title: i18n.t("sidebarDirectory.switchFailed"), description: normalizeAppError(error).message })
    } finally {
      setDirectoryWrites(previous => {
        const next = new Set(previous)
        next.delete(directoryOwner)
        return next
      })
    }
  }

  function handleSandboxEnvironmentChange(value: string) {
    if (composerDraft.identity.getPendingAdmission()) return
    runtimePreferenceRevisionRef.current += 1
    setConfiguredSandboxEnvironmentId(value)
    if (!currentConversationId) runDraft.update({ sandbox: value,
      sandboxPermission: value === selectedSandboxEnvironmentId ? draftOptions.sandboxPermission : undefined,
      followMachine: value === selectedSandboxEnvironmentId ? draftOptions.followMachine : undefined })
    if (activeDraft && draftDirectory) setDraftWorkingDirectory({ ...activeDraft, sandboxOverride: value })
    if (typeof window !== "undefined") {
      const selection = {
        ...modelSelection,
        sandboxEnvironmentId: value,
      }
      if (currentConversationId) {
        writeComposerRuntimeSelectionDraft(
          window.localStorage,
          currentConversationId,
          selection
        )
      } else if (!presetDraft) {
        writeRecentComposerRuntimeSelection(window.localStorage, selection)
      }
    }
  }

  function handleModelProfileChange(value: string, reasoningEffort?: string) {
    if (savingDirectory || directoryBlocked(currentConversationIdRef.current)) return
    if (value === selectedModelProfileId && reasoningEffort === selectedReasoningEffort) return
    const next = { modelProfileId: value, reasoningEffort }
    runtimePreferenceRevisionRef.current += 1
    setModelSelection(next)
    if (!currentConversationId) runDraft.update({ model: next })
    if (typeof window !== "undefined") {
      const selection = {
        ...next,
        sandboxEnvironmentId: configuredSandboxEnvironmentId,
      }
      if (currentConversationId) {
        writeComposerRuntimeSelectionDraft(
          window.localStorage,
          currentConversationId,
          selection
        )
      } else if (!presetDraft) {
        writeRecentComposerRuntimeSelection(window.localStorage, selection)
      }
    }
  }

  function handleCapabilityExposureChange(
    selection: CapabilityExposureSelection
  ) {
    const revision = ++capabilityExposureSaveRevisionRef.current
    const view = { ...sendViewRef.current }
    const ownsView = () => sendViewRef.current.session === view.session &&
      sendViewRef.current.generation === view.generation &&
      currentConversationIdRef.current === conversationId
    capabilityExposureSelectionRef.current = selection
    setCapabilityExposureSelection(selection)
    const conversationId = currentConversationIdRef.current
    if (!conversationId) {
      runDraft.update({ exposure: selection })
      capabilityExposureDraftDirtyRef.current = true
    }
    if (!accessToken || !conversationId) return

    const pendingSaves = capabilityExposurePendingSavesRef.current
    pendingSaves.set(view.generation, (pendingSaves.get(view.generation) ?? 0) + 1)
    capabilityExposureSaveChainRef.current = capabilityExposureSaveChainRef.current
      .catch(() => undefined)
      .then(async () => {
        try {
          const saved = await setConversationCapabilityExposure(
            accessToken,
            conversationId,
            selection
          )
          if (ownsView()) {
            capabilityExposureConfirmedRef.current = saved.selection
            capabilityExposureConfirmedRevisionRef.current = revision
            if (capabilityExposureSaveRevisionRef.current === revision) {
              capabilityExposureSelectionRef.current = saved.selection
              setCapabilityExposureSelection(saved.selection)
            }
          }
        } catch (caught) {
          if (!ownsView()) return
          if (capabilityExposureSaveRevisionRef.current === revision) {
            const confirmed = capabilityExposureConfirmedRef.current
            capabilityExposureSelectionRef.current = confirmed
            setCapabilityExposureSelection(confirmed)
          }
          reportChatError(
            caught,
            i18n.t("chat.composer.capabilityUpdateFailed"),
            i18n.t("chat.composer.capabilityUpdateFailedTitle")
          )
        } finally {
          const remaining = (pendingSaves.get(view.generation) ?? 1) - 1
          if (remaining) pendingSaves.set(view.generation, remaining)
          else pendingSaves.delete(view.generation)
        }
      })
  }

  function handlePromoteToGuided(id: string) {
    const item = preInputQueue.find((q) => q.id === id)
    if (!item || item.status === "promoting") {
      return
    }

    const dbId = id.startsWith("db-") ? Number(id.slice(3)) : null
    if (dbId && accessToken && currentConversationId) {
      const conversationId = currentConversationId
      const generation = humanInputSubmissionGenerationRef.current
      const isCurrentPromotion = () => currentConversationIdRef.current === conversationId && humanInputSubmissionGenerationRef.current === generation
      const guidedEntryId = beginGuidedUserTurn(item.content, item.messageId ? `message:${item.messageId}` : undefined)
      setPreInputQueue((prev) => prev.filter((queueItem) => queueItem.id !== id))
      void promotePendingInput(
        accessToken,
        conversationId,
        dbId
      ).then((response) => {
        if (!isCurrentPromotion()) {
          removeGuidedOptimisticEntry(conversationId, guidedEntryId)
          if (currentConversationIdRef.current === conversationId) {
            void syncLatestConversationMessagesPage(conversationId).catch(() => {})
          }
          return
        }
        void syncLatestConversationMessagesPage(conversationId).catch(() => {})
        setEntries((current) =>
          reduceCurrentTimeline(current, { type:"input-receipt", optimisticId:guidedEntryId, messageId:response.pending_input.message_id })
        )
      }).catch((promoteError) => {
        if (!isCurrentPromotion()) {
          removeGuidedOptimisticEntry(conversationId, guidedEntryId)
          if (currentConversationIdRef.current === conversationId) {
            void syncLatestConversationMessagesPage(conversationId).catch(() => {})
          }
          return
        }
        reportChatError(
          promoteError,
          i18n.t("chat.gateway.promoteFailed"),
          i18n.t("chat.gateway.promoteFailed")
        )
        setEntries((current) => current.filter((entry) => entry.id !== guidedEntryId || (entry.role === "user" && entry.inputProgress?.phase === "accepted")))
        setPreInputQueue((prev) => {
          if (prev.some((queueItem) => queueItem.id === id)) {
            return prev
          }
          return [...prev, { ...item, status: "queued" }]
        })
      })
      return
    }

    setPreInputQueue((prev) => prev.filter((q) => q.id !== id))
    void sendContentToApi(item.content, "guided")
  }

  function handleDeleteFromQueue(id: string) {
    const item = preInputQueue.find((q) => q.id === id)
    if (!item || item.status === "deleting") {
      return
    }

    const dbId = id.startsWith("db-") ? Number(id.slice(3)) : null
    if (dbId && accessToken && currentConversationId) {
      const conversationId = currentConversationId
      const generation = humanInputSubmissionGenerationRef.current
      const isCurrentDelete = () => currentConversationIdRef.current === conversationId && humanInputSubmissionGenerationRef.current === generation
      setPreInputQueue((prev) =>
        prev.map((queueItem) =>
          queueItem.id === id ? { ...queueItem, status: "deleting" } : queueItem
        )
      )
      void deletePendingInput(
        accessToken,
        conversationId,
        dbId
      )
        .then(() => {
          if (!isCurrentDelete()) return
          messageProjectionRequestRef.current += 1
          earlierReadRef.current?.abort()
          void refreshPendingInputsForConversation(conversationId).then(() => syncLatestConversationMessagesPage(conversationId)).catch(() => {})
          setPreInputQueue((prev) => prev.filter((q) => q.id !== id))
        })
        .catch((deleteError) => {
          if (!isCurrentDelete()) return
          reportChatError(
            deleteError,
            i18n.t("chat.gateway.deletePendingFailed"),
            i18n.t("chat.gateway.deletePendingFailed")
          )
          setPreInputQueue((prev) =>
            prev.map((queueItem) =>
              queueItem.id === id ? { ...queueItem, status: "queued" } : queueItem
            )
          )
        })
      return
    }

    setPreInputQueue((prev) => prev.filter((q) => q.id !== id))
  }

  async function handleGuideWaitingInputs() {
    const conversation = currentConversationIdRef.current
    if (!accessToken || !currentSessionId || !conversation || pendingQueueAction !== "idle") return
    const run = runtimeStoreRef.current.get(conversation).currentRun
    if (!run?.accepts_guided_input || run.execution_epoch == null) return
    const selection = getConversationSelectionIdentity()
    const stillSelected = () => currentConversationIdRef.current === conversation
      && getConversationSelectionIdentity().version === selection.version
      && getConversationSelectionIdentity().sessionId === selection.sessionId
    setPendingQueueAction("guiding")
    try {
      const reply = await requestApiJson<{ incomplete: boolean }>(`/gateway/v1/conversations/${encodeURIComponent(conversation)}/pending-inputs/guide`, {
        method: "POST", accessToken, expectedSessionId: currentSessionId,
        body: { run_id: run.id, execution_epoch: run.execution_epoch },
      })
      if (stillSelected() && reply.incomplete) notify.info({ title: i18n.t("guidedQueue.remaining") })
    } catch (error) {
      if (stillSelected()) reportChatError(error, i18n.t("chat.gateway.promoteFailed"), i18n.t("chat.gateway.promoteFailed"))
    } finally {
      if (stillSelected()) {
        void refreshPendingInputsForConversation(conversation).catch(() => {})
        void syncLatestConversationMessagesPage(conversation).catch(() => {})
        setPendingQueueAction("idle")
      }
    }
  }

  async function handleResumePreInputQueue() {
    const conversationId = currentConversationIdRef.current
    if (!accessToken || !conversationId || pendingQueueAction !== "idle") {
      return
    }
    const generation = humanInputSubmissionGenerationRef.current
    const view = { ...sendViewRef.current }
    const isCurrentResume = () => sendViewRef.current.session === view.session && sendViewRef.current.generation === view.generation && currentConversationIdRef.current === conversationId && humanInputSubmissionGenerationRef.current === generation
    const admissionGeneration = runtimeStoreRef.current.get(conversationId).admission?.generation
    const headKey = preInputQueue[0]?.id
    const headId = headKey?.startsWith("db-") ? Number(headKey.slice(3)) : null
    if (admissionGeneration == null || headId == null) return
    setPendingQueueAction("resuming")
    try {
      const retryUnknown = pendingQueueHoldReason === "outcome_unknown"
      if (retryUnknown) {
        const accepted = await confirm({ title: i18n.t("chat.composer.retryUnknownConfirm"), variant: "destructive" })
        if (!accepted || !isCurrentResume()) return
      }
      await resumePendingInputs(accessToken, conversationId, admissionGeneration, headId, retryUnknown)
      if (!isCurrentResume()) return
      pendingInputRequestRef.current += 1
      try {
        await Promise.all([
          refreshConversations(),
          refreshPendingInputsForConversation(conversationId),
          syncLatestConversationMessagesPage(conversationId).catch(() => {}),
        ])
      } catch (caught) {
        if (isCurrentResume()) reportChatError(caught, i18n.t("chat.gateway.syncFailed"),
          i18n.t("chat.gateway.syncFailedTitle"))
      }
    } catch (caught) {
      if (!isCurrentResume()) return
      reportChatError(
        caught,
        i18n.t("chat.composer.resumeQueueFailed"),
        i18n.t("chat.composer.resumeQueueFailed")
      )
    } finally {
      if (isCurrentResume()) setPendingQueueAction("idle")
    }
  }

  async function handleClearPreInputQueue() {
    const conversationId = currentConversationIdRef.current
    if (!accessToken || !conversationId || pendingQueueAction !== "idle") {
      return
    }
    const generation = humanInputSubmissionGenerationRef.current
    const view = { ...sendViewRef.current }
    const isCurrentClear = () => sendViewRef.current.session === view.session && sendViewRef.current.generation === view.generation && currentConversationIdRef.current === conversationId && humanInputSubmissionGenerationRef.current === generation
    setPendingQueueAction("clearing")
    try {
      await clearPendingInputs(accessToken, conversationId)
      if (!isCurrentClear()) return
      messageProjectionRequestRef.current += 1
      earlierReadRef.current?.abort()
      try {
        await refreshPendingInputsForConversation(conversationId)
        if (!isCurrentClear()) return
        await syncLatestConversationMessagesPage(conversationId).catch(() => {})
      } catch (caught) {
        if (isCurrentClear()) reportChatError(caught, i18n.t("chat.gateway.syncFailed"),
          i18n.t("chat.gateway.syncFailedTitle"))
      }
    } catch (caught) {
      if (!isCurrentClear()) return
      reportChatError(
        caught,
        i18n.t("chat.composer.clearQueueFailed"),
        i18n.t("chat.composer.clearQueueFailed")
      )
    } finally {
      if (isCurrentClear()) setPendingQueueAction("idle")
    }
  }

  const resolveApproval = React.useEffectEvent(
    async (entryId: string, approved: boolean, feedback?: string) => {
      await handleResolveApproval(entryId, approved, feedback)
    }
  )

  const handleApproveApproval = React.useCallback(
    (entryId: string) => {
      void resolveApproval(entryId, true)
    },
    []
  )

  const handleRejectApproval = React.useCallback(
    (entryId: string, feedback?: string) => {
      void resolveApproval(entryId, false, feedback)
    },
    []
  )
  const dismissPlan = React.useEffectEvent(handleDismissPlan)
  const onDismissPlan = React.useCallback((entryId: string) => { void dismissPlan(entryId) }, [])

  function handleComposerKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    ) {
      return
    }

    event.preventDefault()
    void handleSend()
  }

  const trialBinding = agentEvolution?.trial_binding
  const currentEvolution = agentEvolution?.conversation_id === currentConversationId ? agentEvolution : null
  const agentSelection = currentEvolution?.effective_selection
  const selectedDefinition = agentSelection?.fingerprint
    ? agentEvolution?.definitions?.find(definition => definition.fingerprint === agentSelection.fingerprint)
    : undefined
  const agentLabel = selectedDefinition?.display_name || selectedDefinition?.agent_profile_id ||
    (agentSelection?.source === "system" ? i18n.t("workbench.defaultAgent") : null)
  const trialAnswer = findEligibleTrialAnswer(renderedEntries, agentEvolution)
  const canAcceptTrial = Boolean(
    agentEvolution?.actions.some(
      (action) => action.action === "accept_definition_trial" && action.enabled
    )
  )
  const canRollbackTrial = Boolean(
    agentEvolution?.actions.some(
      (action) => action.action === "rollback_definition_trial" && action.enabled
    )
  )

  async function resolveInlineTrial(action: "accept" | "rollback") {
    if (!accessToken || !agentEvolution || !trialBinding || trialBinding.mode !== "trial") {
      return
    }
    const accepted = await confirm({
      title:
        action === "accept"
          ? "确认保留生成这条回答的 Agent 版本？"
          : "确认恢复试用前的 Agent 版本？外部工具已经产生的副作用不会回滚。",
      variant: action === "rollback" ? "destructive" : "default",
    })
    if (!accepted) return

    setTrialVerdictBusy(action)
    try {
      await updateAgentDefinitionTrial(accessToken, {
        action,
        conversation_id: agentEvolution.conversation_id,
        workspace_id: agentEvolution.workspace_id ?? undefined,
        expected_version: trialBinding.version,
      })
      await refreshAgentEvolution()
      publishAgentEvolutionChanged({
        conversationId: agentEvolution.conversation_id,
        workspaceId: agentEvolution.workspace_id ?? null,
      })
      notify.success({
        title: action === "accept" ? "已保留此 Agent 版本" : "已恢复之前的 Agent 版本",
      })
    } catch (caught) {
      reportChatError(caught, "Agent 版本裁决失败，请刷新后重试。", "Agent 版本裁决失败")
      await refreshAgentEvolution().catch(() => {})
    } finally {
      setTrialVerdictBusy(null)
    }
  }

  return <ContextInjectionAccessProvider accessToken={accessToken} sessionId={currentSessionId}
    conversationId={currentConversationId} visible={visible && (readingDialogue || trajectoryOpen)}>
    <div className="chat-conversation relative flex min-h-0 flex-1 flex-col">
      {navigationTarget ? createPortal(
        <ConversationNavigation
          selectedConversationId={currentSubagent?.subagent_root_id ?? currentConversationId}
          conversations={headerConversations}
          onSelectConversation={(id) => { selectConversationTarget(id); onReveal?.(id) }}
          onStartDirectory={startNewChat}
        />,
        navigationTarget,
      ) : null}
      {visible && <ConversationHeading target={headerTarget} conversationId={currentConversationId} title={selectedConversationTitle}
        parentConversation={currentSubagent?.subagent_parent_id ? {
          open: () => selectConversationTarget(currentSubagent.subagent_parent_id!),
          title: conversations.find(item => item.id === currentSubagent.subagent_parent_id)?.title,
        } : undefined}
        agentLabel={agentLabel}
        activity={dock && <SessionPanel dockTarget={viewStack} active={readingDialogue && isPageActive} executing={isAwaitingVisibleResponse}
          pageSize={activityPageSize}
          machineChangesEnabled={Boolean(nativeCatalog.data) && nativeCatalog.data?.sources?.find(source => source.source === "sandbox")?.enabled !== false}
          openResource={dock.openResource} />}
        exportConversation={accessToken ? chatExport.exportConversation : undefined} exporting={chatExport.busy}
        rename={accessToken ? renameConversation : undefined} />}
      {currentConversationId &&
        <ConversationTabs active={activeView} extras={extraViews} select={view => selectView(currentConversationId, view)} />}
      {retryPage && <button type="button" className="py-1 text-xs text-muted-foreground hover:text-foreground"
        onClick={retryPage.load}>{i18n.t(retryPage.failed ? "chat.modelAttempts.retryPage" : "chat.modelAttempts.more")}</button>}
      <div ref={setViewStack} className="relative min-h-0 flex-1" data-conversation-views>
        {currentConversationId && <div id="workbench-trajectory-view" role="tabpanel" aria-labelledby="workbench-trajectory-tab"
          hidden={!trajectoryOpen} className={trajectoryOpen ? "conversation-secondary-view" : "hidden"}>
          {trajectoryOpen && <ConversationView id="trajectory">
            {childView?.conversation === currentConversationId && <div className="max-h-[40%] overflow-auto border-b">
              <button type="button" className="float-right m-2" aria-label={i18n.t("common.close")} onClick={() => setChildView(null)}>×</button>
              <ChildDocument conversation={childView.conversation} agent={childView.agent} />
            </div>}
            <React.Suspense fallback={<p role="status" className="p-5 text-sm text-muted-foreground">{i18n.t("common.loading")}</p>}>
              <ConversationTrajectory key={currentConversationId} initialLoading={isLoadingMessages && !renderedEntries.length}
                attempts={modelAttempts}
                interactingRows={interactingRows}
                entries={renderedEntries} focus={selectedView?.focus} hasOlder={hasOlderEntries} loading={isLoadingOlderEntries}
                loadOlder={() => {
                  if (!hasHiddenLoadedEntries) return loadOlderConversationMessagesPage()
                  setRenderedEntryLimit(n => n + RENDERED_ENTRY_INCREMENT)
                  return true
                }}
                accessToken={accessToken} conversation={currentConversationId} inspection={observationAccess} selectedRun={inspectedRun?.runId}
                selectRun={id => setInspectedRun(id ? { conversationId: currentConversationId, runId: id } : null)}
                returnTo={returnToChatRow} />
            </React.Suspense>
          </ConversationView>}
        </div>}
      {visible && extensionView && <section key={extensionView.id} aria-label={extensionView.label} className="conversation-secondary-view overflow-auto">
        {nativeView && currentConversationId
          ? <WorkbenchPluginDocument key={`${currentSessionId}/${currentConversationId}/${nativeView.key}/${nativeView.revision}`}
              view={nativeView} conversation={currentConversationId} label={extensionView.label}
              onRevoked={reloadPackages}
              onChild={dock ? agent => dock.openResource({ kind: "child", conversation: currentConversationId, agent }) : undefined} />
          : <ConversationView id={extensionView.id} />}
      </section>}
      <SidebarContent className={`absolute inset-0 flex flex-col overflow-hidden ${readingDialogue ? "bg-background" : "pointer-events-none"}`}>
        {activeFeedback && <ConversationFeedbackDialog key={`${activeFeedback.session}/${activeFeedback.conversation}/${activeFeedback.sequence}`}
          conversation={activeFeedback.conversation} sequence={activeFeedback.sequence} vote={activeFeedback.helpful} onClose={() => setFeedbackTarget(undefined)} />}
        {visible && readingDialogue && accessToken && currentConversationId && displayedConversationId === currentConversationId
          && !isSubmittingInput && !planUnderReview?.planReview && <SelectedMessageQuote
            key={currentConversationId + "/" + imageReferenceSelectionVersion} viewport={scrollViewportRef} onQuote={text => {
              const owner = getConversationSelectionIdentity()
              return currentConversationIdRef.current === currentConversationId && owner.sessionId === currentSessionId &&
                owner.version === imageReferenceSelectionVersion && !!quoteTarget.current?.insert(text)
            }} />}
        {visible && readingDialogue && currentConversationId && <ConversationTurnRail
          key={`turn-rail:${currentConversationId}`} entries={renderedEntries} viewport={scrollViewportRef}
          hasEarlier={hasOlderEntries} loading={isLoadingOlderEntries}
          onEarlier={() => loadOlderConversationMessagesPage(true)} onJump={returnToChatRow} />}
        <ChatScrollBody
          reading={readingDialogue}
          labelled={!!currentConversationId}
          onComposerHeight={recordComposerHeight}
          empty={renderedEntries.length === 0 && !isAwaitingVisibleResponse && !isLoadingMessages}
          scrollViewportRef={scrollViewportRef}
          widthContainer={viewStack}
          onViewportScroll={handleViewportScroll}
          onViewportScrollIntent={handleViewportScrollIntent}
          hasOlderEntries={hasOlderEntries}
          isLoadingOlderEntries={isLoadingOlderEntries}
          olderEntriesError={olderMessagesError}
          onLoadOlderConversationMessagesPage={() => {
            if (userScrollDirectionRef.current === "up") void loadOlderConversationMessagesPage()
          }}
          showScrollToBottom={showScrollToBottom}
          onScrollToBottomClick={handleScrollToBottomClick}
          onStreamingContentProgress={handleStreamingContentProgress}
          composer={
            <>
              {directoryBrowser === directoryScope && accessToken && <WorkingDirectoryPicker
                key={directoryScope} token={accessToken} preferredEnvironment={selectedSandboxEnvironmentId}
                onClose={() => setDirectoryBrowser(null)} onPick={candidate => changeDirectory(candidate, true)} />}
              {!planning.todo && <AgentPlanPanel tool={currentPlanTool} />}
              <ConversationGoalControls
                key={JSON.stringify([currentSessionId, currentConversationId, imageReferenceSelectionVersion, newDraftIdentity])}
                ref={goalControls}
                sessionId={currentSessionId}
                accessToken={accessToken}
                conversationId={currentConversationId}
                goalChangeVersion={goalChangeVersion}
                observedRun={selectedRuntime?.currentRun ? `${selectedRuntime.currentRun.id}:${selectedRuntime.currentRun.version}` : null}
                pageActive={visible && isPageActive}
                captureSelection={captureGoalSelection}
                runtime={goalRuntime}
                reserveConversation={reserveGoalConversation}
                onRoundChange={id => {
                  void syncLatestConversationMessagesPage(id, null, "coalesce").catch(() => {})
                }}
              />
              {currentConversationId && compactingConversation === currentConversationId &&
                <div role="status" className="px-4 pb-1 text-center text-xs text-muted-foreground">
                  {i18n.t("chat.contextRecords.manualRunning")}
                </div>}

              {planUnderReview?.planReview && currentConversationId ? (
                <div className="mx-auto w-full max-w-[780px] px-3 pb-3" data-plan-review-composer>
                  <PlanReviewCard key={planUnderReview.planReview.id} plan={planUnderReview.planReview}
                    conversation={currentConversationId} status={i18n.t("planning.waiting")} error={planUnderReview.error}
                    actions={{ disabled: planUnderReview.status !== "pending" && planUnderReview.status !== "error",
                      approve: () => handleApproveApproval(planUnderReview.id),
                      revise: feedback => handleRejectApproval(planUnderReview.id, feedback),
                      dismiss: () => onDismissPlan(planUnderReview.id),
                    }} />
                </div>
              ) : <DraftChatComposer
                quoteTarget={quoteTarget}
                childConversation={!!currentSubagent}
                historicalInput={historicalInput}
                conversations={conversations}
                planMode={planning.mode}
                todo={planning.todo}
                draftDirectory={!currentSubagent ? {
                  value: workingDirectory?.id ?? "",
                  options: workingDirectories,
                  locked: directoryLocked,
                  saving: savingDirectory,
                  missing: missingDirectory,
                  onVerify: directoryUnconfirmed ? () => void changeDirectory(
                    workingDirectories.find(item => item.id === directoryMove.target), false, true,
                  ) : undefined,
                  onChange: handleDirectoryChoice,
                } : undefined}
                getConversationSelectionIdentity={getConversationSelectionIdentity}
                attachedImages={imageDraft.images}
                imageCount={imageDraft.items.length}
                imagesReady={imageDraft.ready}
                onImageFiles={imageDraft.enabled ? imageDraft.addFiles : undefined}
                onAttachmentFiles={fileUploads.enabled ? fileUploads.add : undefined}
                onWorkspaceImageSelect={imageDraft.addReference}
                onAttachmentReference={acceptAttachment}
                onOpenTrajectory={currentConversationId ? () => {
                  if (currentConversationIdRef.current === currentConversationId) openTrajectory(currentConversationId)
                } : undefined}
                onCompact={canManuallyCompact ? handleManualCompaction : undefined}
                fileAttachments={fileUploads.items.length || fileUploads.rejected > 0 ? <FileAttachmentUploads uploads={fileUploads} /> : undefined}
                imageAttachments={<ImageAttachments items={imageDraft.items} accessToken={accessToken} onRemove={id => {
                  const image = imageDraft.items.find(item => item.id === id)?.image
                  if (image) setComposer(removeImageFileReference(draftIdentity.getText(), image))
                  imageDraft.remove(id)
                }} onRetry={(item) => { void imageDraft.retry(item) }} />}
                isFullScreen={isFullScreen}
                draft={draftIdentity}
                isSending={isSending}
                canStop={canStop}
                isSubmittingInput={isSubmittingInput}
                retrySend={Boolean(composerDraft.pending)}
                sendDisabledReason={directoryUnconfirmed ? i18n.t("sidebarDirectory.unconfirmed")
                  : savingDirectory ? i18n.t("sidebarDirectory.switching")
                  : missingDirectory ? i18n.t("sidebarDirectory.missing")
                  : savingPermissions ? i18n.t("toolPermissions.saving")
                  : draftPermission.error ? i18n.t("toolPermissions.unconfirmed")
                  : draftPermission.loading ? i18n.t("common.loading")
                  : awaitingRuntimeSelection ? i18n.t("chat.composer.conversationRuntimeUnconfirmed")
                  : fileUploads.items.length ? i18n.t("fileAttachments.wait") : undefined}
                canPromoteToGuided={
                  selectedRuntime?.currentRun?.accepts_guided_input === true
                }
                canResumePreInputQueue={canResumePreInputQueue}
                pendingQueueHoldReason={pendingQueueHoldReason}
                blockedPreInputErrorCode={blockedPreInputErrorCode}
                pendingQueueAction={pendingQueueAction}
                preInputQueue={displayedPreInputQueue}
                accessToken={accessToken}
                workspaces={workspaces}
                referenceCatalogSessionId={visible ? currentSessionId : null}
                machineReferencePath={workingDirectory?.environment_id === selectedSandboxEnvironmentId ? workingDirectory.path : "."}
                currentWorkspaceId={attachmentWorkspace?.id}
                fileReferenceScope={currentConversationId ?? "new"}
                draftSessionId={currentSessionId}
                inputIdentity={composerDomHandoff?.conversationId === currentConversationId
                  ? composerDomHandoff.identity
                  : currentConversationId ?? newDraftIdentity}
                modelProfiles={modelProfiles}
                auxiliaryVisionAvailable={auxiliaryVisionAvailable}
                isModelCatalogLoaded={isModelCatalogLoaded}
                isModelCatalogLoading={modelCatalog.isLoading || modelCatalog.isRefreshing}
                modelCatalogError={modelCatalog.error ? i18n.t("chat.composer.modelCatalogFailed") : null}
                onModelCatalogRefresh={() => { void modelCatalog.reload() }}
                isSandboxCatalogLoaded={isSandboxCatalogLoaded}
                sandboxCatalogError={sandboxCatalog.error ? i18n.t("chat.composer.sandboxCatalogFailed") : null}
                selectedModelProfileId={selectedModelProfileId}
                sandboxOptions={sandboxOptions}
                isRefreshingSandboxOptions={isRefreshingSandboxOptions}
                selectedSandboxEnvironmentId={selectedSandboxEnvironmentId}
                capabilityExposureSelection={capabilityExposureSelection}
                capabilityExposurePolicy={capabilityExposurePolicy}
                capabilityExposureDraftStatus={capabilityExposureDraftStatus}
                capabilityCatalog={capabilityCatalog}
                capabilitySkills={capabilitySkills}
                onCatalogOpenChange={setCatalogOpen}
                capabilityCatalogStatus={capabilityCatalogStatus}
                onCapabilityCatalogRefresh={() =>
                  setCapabilityCatalogRevision((revision) => revision + 1)
                }
                draftReadOnly={!currentConversationId && draftReadOnly}
                agentIterationRequested={iterationRequest(currentConversationId) ?? false}
                agentIterationMode={currentEvolution?.effective_mode}
                isAgentIterationLoading={isAgentIterationLoading}
                agentIterationUnavailableReason={currentEvolution?.unavailable_reason}
                onComposerKeyDown={handleComposerKeyDown}
                onModelProfileChange={handleModelProfileChange}
                selectedReasoningEffort={selectedReasoningEffort}
                onSandboxEnvironmentChange={handleSandboxEnvironmentChange}
                onSandboxOptionsRefresh={() => {
                  void refreshSandboxOptions()
                }}
                onCapabilityExposureChange={handleCapabilityExposureChange}
                conversationPermissions={accessToken && currentSessionId ? ref => <ConversationPermissionSetting
                  ref={ref} conversation={currentConversationId} environment={selectedSandboxEnvironmentId}
                  machine={selectedMachine?.label} personalScope={!currentSubagent}
                  disabled={savingPermissions || isSubmittingInput || !!activeDraft?.locked || !!reservedConversation}
                  draftReadOnly={draftReadOnly} draftPermission={draftPermission.preview}
                  draftLoading={draftPermission.loading} draftError={draftPermission.error}
                  onRetryDefault={draftPermission.retry}
                  onSaving={saving => setPermissionWrites(writes => {
                    const next = new Set(writes)
                    if (saving) next.add(permissionOwner)
                    else next.delete(permissionOwner)
                    return next
                  })}
                  onChange={(readOnly, sandboxPermission) => {
                    if (currentConversationId) setCapabilityCatalogRevision(revision => revision + 1)
                    else runDraft.update({ readOnly, sandboxPermission, followMachine: !readOnly && !sandboxPermission })
                  }} /> : undefined}
                onCapabilityExposureDraftRefresh={refreshCapabilityExposureDraft}
                onAgentIterationChange={(requested) => {
                  void handleAgentIterationChange(requested)
                }}
                onSend={() => {
                  void handleSend()
                }}
                onStop={() => {
                  void handleStop()
                }}
                onPromoteToGuided={handlePromoteToGuided}
                onGuideWaitingInputs={handleGuideWaitingInputs}
                onExportConversation={currentConversationId && accessToken && !chatExport.busy ? () => void chatExport.exportConversation("markdown") : undefined}
                onConversationFeedback={currentConversationId && accessToken ? () => openFeedback(0) : undefined}
                onDeleteFromQueue={handleDeleteFromQueue}
                onResumePreInputQueue={() => {
                  void handleResumePreInputQueue()
                }}
                onClearPreInputQueue={() => {
                  void handleClearPreInputQueue()
                }}
              />}
              {currentConversationId && <ConversationStatisticsDock
                key={`${currentConversationId}:${visible}`} statistics={statistics} />}
            </>
          }
        >
          <ConversationView id="chat"><ChatMessageList
            key={currentConversationId ?? "draft"}
            currentRun={selectedRuntime?.currentRun}
            onRetryTurn={conversationIdle && !awaitingRuntimeSelection && displayedConversationId === currentConversationId ? handleRetryTurn : undefined}
            planningConversationId={currentConversationId}
            rowWindowRef={rowWindowRef}
            onOpenConversation={selectConversationTarget}
            compactingRunId={compactingRunId}
            accessToken={accessToken}
            onImageReference={imageDraft.addReference}
            onInspectRun={currentConversationId ? inspectRun : undefined}
            onForkReply={accessToken && currentConversationId && displayedConversationId === currentConversationId ? handleForkReply : undefined}
            onReplyFeedback={accessToken && currentConversationId && displayedConversationId === currentConversationId ? openFeedback : undefined}
            forkingReplySeq={forkingReply && forkingReply.sessionId === currentSessionId &&
              forkingReply.version === imageReferenceSelectionVersion ? forkingReply.messageSeq : null}
            entries={renderedEntries}
            interactingRows={interactingRows}
            runUsage={statistics?.recent_runs}
            modelAttempts={modelAttempts}
            unrepresentedAttempts={unrepresentedAttempts}
            modelDisplayNames={modelDisplayNames}
            sandboxDisplayNames={sandboxDisplayNames}
            hasOlderEntries={hasOlderEntries}
            isLoadingOlderEntries={isLoadingOlderEntries}
            olderEntriesError={olderMessagesError}
            runningRun={isAwaitingVisibleResponse ? selectedRuntime.currentRun : null}
            runClockPaused={selectedRuntime?.connection !== "open"}
            isLoadingInitial={
              isLoadingMessages && displayedConversationId === currentConversationId
            }
            onLoadOlderConversationMessagesPage={() => void loadOlderConversationMessagesPage(true)}
            olderReadCount={olderReadCount}
            onStopOlderRead={() => earlierReadRef.current?.abort()}
            onLoadOlderContextRecords={loadOlderContextRecords}
            onStreamingContentProgress={handleStreamingContentProgress}
            onApproveApproval={handleApproveApproval}
            onRejectApproval={handleRejectApproval}
            activePlanReviewId={planUnderReview?.planReview?.id}
            activeHumanRunId={selectedPendingUserInput?.runId ?? selectedPendingApproval?.runId ?? null}
            activeHumanNeedId={selectedPendingUserInput?.needId ?? selectedPendingApproval?.needId ?? null}
            activeHumanNeedKind={selectedPendingApproval ? "approval" : selectedPendingUserInput ? "user_input" : null}
            onSubmitUserInput={selectedPendingUserInput ? handleSubmitUserInput : undefined}
            trialVerdict={
              trialAnswer
                ? {
                    entryId: trialAnswer.id,
                    busyAction: trialVerdictBusy,
                    canAccept: canAcceptTrial,
                    canRollback: canRollbackTrial,
                    onAccept: () => void resolveInlineTrial("accept"),
                    onRollback: () => void resolveInlineTrial("rollback"),
                  }
                : null
            }
          /></ConversationView>
        </ChatScrollBody>
      </SidebarContent>
      </div>

    </div>
  </ContextInjectionAccessProvider>
}
