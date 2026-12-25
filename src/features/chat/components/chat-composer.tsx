import { ADD_WORKSPACE_REFERENCE, type AddFileRequest } from "@/features/workspace/components/add-file-to-conversation"
import { pendingHoldReasonKey } from "@/features/chat/model/pending-queue-presentation"
import type { ImageReference } from "@/lib/image-reference"
import type { useConversationSession } from "@/features/auth/app-session"
import { useSessionWorkbenchPluginCatalog } from "@/features/plugins/workbench-plugin-api"
import { ConversationReferenceMenu } from "./conversation-references"
import { WorkspaceFileMenu, type FileMenuHandle } from "./workspace-file-menu"
import { MachineReferenceMenu } from "./machine-reference-menu"
import { fileAddress } from "@/app/dsh/resource-address"
import { WorkspaceFileTags } from "./workspace-file-tags"
import { observeComposition } from "@/app/dsh/document-primitives.js"
import { quoteBlock } from "@/lib/message-quotes"
import { InlineDraftEditor, draftAtoms, type InlineHandle, type InitialDraft } from "./inline-draft-editor"
import { QuotedText } from "./quote-preview"
import { SkillReferenceText } from "./skill-reference-text"
import { applyChatInputEdit, chatInputPreview, joinChatInput, makeSkillReference, replaceChatInputRange, splitChatInput, type SkillReference, type SkillReferenceRange } from "../model/chat-input-references"
import { GOAL_COMMAND_PREFIX } from "../model/goal-command"
import { referenceMatchesImage, fileMentionAt, mergeReferences, referenceUri, MAX_FILE_REFERENCES, type WorkspaceFileReference } from "@/lib/workspace-file-reference"
import { notify } from "@/lib/app/notifications"
import { Notice } from "@/components/app/notice"
import { ComposerRunSettings, type ComposerRunSettingsHandle } from "./composer-run-settings"
import { ComposerCommandMenu, composerCommandOptionId, type ComposerCommand } from "./composer-command-menu"
import type { ConversationPlanMode, ConversationTodo } from "../api/conversation-planning"
import { TodoPanel } from "./todo-panel"
import { ImageFileInput } from "./image-file-input"
import { ComposerAttachmentPicker } from "./composer-attachment-picker"
import * as React from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { StatusBadge } from "@/components/app"
import { OverlayPresentationContext } from "@/components/ui/overlay-presentation"
import { Popover, PopoverAnchor, PopoverTrigger } from "@/components/ui/popover"
import {
  ComposerSingleSelect,
  type ComposerSingleSelectHandle,
  type ComposerSingleSelectOption,
} from "@/features/chat/components/composer-single-select"
import { ModelProfileSelect, type SelectableModelProfile } from "./model-profile-select"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group"
import { SidebarFooter } from "@/components/ui/sidebar"
import type {
  AgentIterationMode,
  CapabilityExposurePolicy,
  CapabilityExposureSelection,
  CapabilityCatalogEntry, CapabilityCatalogSkill, ConversationWorkingDirectory,
} from "@/lib/api/api-client"
import {
  ArrowUpIcon,
  BookOpenIcon,
  BoxIcon,
  CircleDashedIcon,
  DatabaseIcon,
  FileTextIcon,
  FolderIcon,
  GripVerticalIcon,
  ListTreeIcon,
  LoaderCircleIcon,
  PlusIcon,
  RotateCcwIcon,
  SendHorizontalIcon,
  SlidersHorizontalIcon,
  SquareIcon,
  TargetIcon,
  Trash2Icon,
  WifiOffIcon,
  XIcon,
} from "lucide-react"

export type PreInputQueueItem = {
  holdReason?: string | null
  inTimeline?: boolean
  messageId?: string
  id: string
  content: string
  status?: "queued" | "promoting" | "deleting"
}

function commandQuery(text: string) {
  return text.match(/^\/([\p{L}\p{N}_.-]*)$/u)?.[1]?.toLocaleLowerCase()
}

const PLAN_COMMAND_PREFIX = /^\s*(\/plan)(?=\s|$)/u

function renderComposerText(text: string, offset: number) {
  if (offset !== 0) return text
  const match = GOAL_COMMAND_PREFIX.exec(text) ?? PLAN_COMMAND_PREFIX.exec(text)
  if (!match) return text

  const [prefix, token] = match
  return <>
    {prefix.slice(0, prefix.length - token.length)}
    <span data-chat-composer-command={token.slice(1).toLowerCase()} className="chat-command-token">{token}</span>
    {text.slice(prefix.length)}
  </>
}

export type ComposerQuoteTarget = { insert(text: string): boolean }

type ChatComposerProps = {
  quoteTarget?: React.Ref<ComposerQuoteTarget>
  planMode?: ConversationPlanMode | null
  todo?: ConversationTodo | null
  conversations?: { id: string; title?: string | null }[]
  draftDirectory?: {
    value: string
    options: ConversationWorkingDirectory[]
    locked?: boolean
    saving?: boolean
    missing?: boolean
    onVerify?: () => void
    onChange: (value: string) => void
  }
  getConversationSelectionIdentity?: ReturnType<typeof useConversationSession>["getConversationSelectionIdentity"]
  inputDisabledReason?: string
  sendDisabledReason?: string
  retrySend?: boolean
  onWorkspaceImageSelect?: (image: ImageReference) => void
  onAttachmentReference?: (file: WorkspaceFileReference) => void
  onOpenTrajectory?: () => void
  onCompact?: () => boolean
  imageAttachments?: React.ReactNode
  fileAttachments?: React.ReactNode
  attachedImages?: ImageReference[]
  imageCount?: number
  imagesReady?: boolean
  onImageFiles?: (files: File[]) => void
  onAttachmentFiles?: (files: File[]) => void
  isFullScreen: boolean
  composer: string
  historicalInput?: string
  isSending: boolean
  canStop?: boolean
  isSubmittingInput: boolean
  childConversation?: boolean
  canPromoteToGuided: boolean
  canResumePreInputQueue: boolean
  pendingQueueHoldReason: string | null
  blockedPreInputErrorCode?: string | null
  pendingQueueAction: "idle" | "resuming" | "clearing" | "guiding"
  preInputQueue: PreInputQueueItem[]
  fileReferenceScope?: string
  /** Presentation identity; only the owning draft-to-conversation handoff preserves it. */
  inputIdentity?: string
  draftSessionId?: string | null
  accessToken?: string | null
  workspaces?: { id: string; name: string }[]
  currentWorkspaceId?: string
  referenceCatalogSessionId?: string | null
  machineReferencePath?: string
  modelProfiles: SelectableModelProfile[]
  auxiliaryVisionAvailable?: boolean
  isModelCatalogLoaded: boolean
  isModelCatalogLoading: boolean
  modelCatalogError: string | null
  onModelCatalogRefresh: () => void
  isSandboxCatalogLoaded: boolean
  sandboxCatalogError: string | null
  selectedModelProfileId: string
  selectedReasoningEffort?: string
  sandboxOptions: { environmentId: string; providerId?: string; label: string; status: string; inactiveLastSeen?: string }[]
  isRefreshingSandboxOptions: boolean
  selectedSandboxEnvironmentId: string
  capabilityExposureSelection: CapabilityExposureSelection | null
  capabilityExposurePolicy: CapabilityExposurePolicy | null
  capabilityExposureDraftStatus: "idle" | "loading" | "ready" | "error"
  capabilityCatalog: CapabilityCatalogEntry[]
  capabilitySkills?: CapabilityCatalogSkill[]
  onCatalogOpenChange?: (open: boolean) => void
  capabilityCatalogStatus: "idle" | "loading" | "ready" | "error"
  onCapabilityCatalogRefresh: () => void
  conversationPermissions?: (ref: React.Ref<{ open(): boolean }>) => React.ReactNode
  draftReadOnly?: boolean
  agentIterationRequested: boolean
  agentIterationMode?: AgentIterationMode
  isAgentIterationLoading: boolean
  agentIterationUnavailableReason?: string | null
  onComposerChange: (value: string) => void
  onComposerKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void
  onModelProfileChange: (value: string, reasoningEffort?: string) => void
  onSandboxEnvironmentChange: (value: string) => void
  onSandboxOptionsRefresh: () => void
  onCapabilityExposureChange: (selection: CapabilityExposureSelection) => void
  onCapabilityExposureDraftRefresh: () => void
  onAgentIterationChange: (requested: boolean) => void
  onSend: () => void
  onStop: () => void
  onPromoteToGuided: (id: string) => void
  onGuideWaitingInputs?: () => void
  onExportConversation?: () => void
  onConversationFeedback?: () => void
  onDeleteFromQueue: (id: string) => void
  onResumePreInputQueue: () => void
  onClearPreInputQueue: () => void
}

export function ChatComposer({
  quoteTarget,
  planMode,
  todo,
  attachedImages = [], onWorkspaceImageSelect, onAttachmentReference, onOpenTrajectory, onCompact, imageAttachments, fileAttachments, imageCount = 0, imagesReady = true, onImageFiles, onAttachmentFiles,
  draftDirectory,
  composer,
  historicalInput,
  childConversation = false,
  isSending,
  canStop = isSending,
  isSubmittingInput,
  canPromoteToGuided,
  canResumePreInputQueue,
  pendingQueueHoldReason,
  blockedPreInputErrorCode,
  pendingQueueAction,
  preInputQueue,
  conversations = [], getConversationSelectionIdentity, accessToken, workspaces = [], currentWorkspaceId, fileReferenceScope, inputIdentity, draftSessionId,
  modelProfiles,
  auxiliaryVisionAvailable = false,
  isModelCatalogLoaded,
  isModelCatalogLoading,
  modelCatalogError,
  onModelCatalogRefresh,
  isSandboxCatalogLoaded,
  sandboxCatalogError,
  selectedModelProfileId,
  selectedReasoningEffort,
  sandboxOptions,
  isRefreshingSandboxOptions,
  selectedSandboxEnvironmentId,
  capabilityExposureSelection,
  capabilityExposurePolicy,
  capabilityExposureDraftStatus,
  capabilityCatalog,
  capabilitySkills,
  onCatalogOpenChange,
  capabilityCatalogStatus,
  onCapabilityCatalogRefresh,
  conversationPermissions,
  draftReadOnly,
  agentIterationRequested,
  agentIterationMode,
  isAgentIterationLoading,
  agentIterationUnavailableReason,
  onComposerChange,
  onComposerKeyDown,
  onModelProfileChange,
  onSandboxEnvironmentChange,
  onSandboxOptionsRefresh,
  onCapabilityExposureChange,
  onCapabilityExposureDraftRefresh,
  onAgentIterationChange,
  onSend,
  onStop,
  onPromoteToGuided,
  onGuideWaitingInputs,
  onExportConversation,
  onConversationFeedback,
  onDeleteFromQueue,
  onResumePreInputQueue,
  onClearPreInputQueue,
  inputDisabledReason,
  sendDisabledReason,
  retrySend = false,
  referenceCatalogSessionId = null,
  machineReferencePath,
}: ChatComposerProps) {
  const { t } = useTranslation()
  const [menuScope, setMenuScope] = React.useState<string | null>(null)
  const scope = `${accessToken}:${fileReferenceScope}:${currentWorkspaceId}`
  const editorIdentity = JSON.stringify([draftSessionId ?? referenceCatalogSessionId ?? accessToken, inputIdentity ?? fileReferenceScope, currentWorkspaceId])
  const draftScope = `${scope}:${inputIdentity}`
  const [cursor, setCursor] = React.useState(0)
  const textareaRef = React.useRef<HTMLTextAreaElement>(null)
  const inlineRef = React.useRef<InlineHandle>(null)
  const editorHost = React.useRef<HTMLDivElement>(null)
  const pendingFocus = React.useRef<{ scope: string; position: number } | null>(null)
  const [inlineOwner, setInlineOwner] = React.useState<{ scope: string; initial?: InitialDraft }>()
  const highlightLayerRef = React.useRef<HTMLDivElement>(null)
  const imageInputRef = React.useRef<HTMLInputElement>(null)
  const menuRef = React.useRef<FileMenuHandle>(null)
  const modelPickerRef = React.useRef<ComposerSingleSelectHandle>(null)
  const permissionRef = React.useRef<{ open(): boolean }>(null)
  const runSettingsRef = React.useRef<ComposerRunSettingsHandle>(null)
  const composing = React.useRef(false)
  const composition = React.useRef<ReturnType<typeof observeComposition> | null>(null)
  React.useLayoutEffect(() => {
    const guard = observeComposition(document)
    composition.current = guard
    return () => { guard.dispose(); composition.current = null; composing.current = false }
  }, [editorIdentity])
  const recalled = React.useRef<{ scope: string; text: string } | null>(null)
  const unnamedSkill = t("chat.composer.skillReference")
  const draft = React.useMemo(() => splitChatInput(composer, unnamedSkill), [composer, unnamedSkill])
  const inlineSeed = inlineOwner?.scope === editorIdentity ? inlineOwner : undefined
  const rich = !!inlineSeed || draftAtoms(draft.text).length > 0
  if (!inlineSeed && (inlineOwner || rich)) setInlineOwner(rich ? { scope: editorIdentity } : undefined)
  const hasSkillReferences = draft.skillReferences.length > 0
  const hasInputHighlights = !rich && (hasSkillReferences || GOAL_COMMAND_PREFIX.test(draft.text) || PLAN_COMMAND_PREFIX.test(draft.text))
  const planHintId = React.useId()
  const showPlanHint = /^\/plan[ \t]+$/u.test(draft.text)
  const plansNextInput = planMode?.pending ?? planMode?.active ?? false
  const pendingPlanStatus = planMode?.pending == null ? undefined
    : t(planMode.pending ? "planning.entering" : "planning.leaving")
  React.useLayoutEffect(() => {
    const textarea = textareaRef.current
    const layer = highlightLayerRef.current
    if (!textarea || !layer) return
    const sync = () => {
      layer.style.width = `${textarea.clientWidth}px`
      layer.scrollTop = textarea.scrollTop
    }
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(textarea)
    textarea.addEventListener("scroll", sync, { passive: true })
    return () => {
      observer.disconnect()
      textarea.removeEventListener("scroll", sync)
    }
  }, [draftScope, hasInputHighlights])
  const visibleFileReferences = draft.fileReferences.filter(ref => !attachedImages.some(image => referenceMatchesImage(ref, image)))
  const [preferredReferenceSource, setReferenceSource] = React.useState<"files" | "conversations" | "machine">("files")
  const trigger = menuScope === draftScope ? fileMentionAt(draft.text, cursor) : undefined
  const showFileMenu = Boolean(trigger) && Boolean(accessToken)
  const presentation = React.useContext(OverlayPresentationContext)
  const commandScope = `${draftScope}:${referenceCatalogSessionId}:${presentation}:${selectedSandboxEnvironmentId}:${selectedModelProfileId}`
  const attachmentOwner = JSON.stringify([referenceCatalogSessionId, fileReferenceScope, inputIdentity, currentWorkspaceId, presentation, selectedSandboxEnvironmentId])
  const [attachmentScope, setAttachmentScope] = React.useState<string | null>(null)
  const [attachmentAttempts] = React.useState(() => new Map<string, string>())
  const attachmentOpen = attachmentScope === attachmentOwner
  const referenceCatalogEnabled = Boolean(referenceCatalogSessionId)
  const referenceCatalog = useSessionWorkbenchPluginCatalog(accessToken ?? null, referenceCatalogSessionId,
    referenceCatalogEnabled && (showFileMenu || attachmentOpen), referenceCatalogEnabled)
  const referenceSourcesLoading = referenceCatalogEnabled && (referenceCatalog.state === "idle" || referenceCatalog.isLoading)
  const referenceSourcesAvailable = !referenceCatalogEnabled || Boolean(referenceCatalog.data)
  const sources = referenceCatalog.data?.sources
  const sandboxSourceAvailable = referenceSourcesAvailable && sources?.find(source => source.source === "sandbox")?.enabled !== false
  const selectedMachine = sandboxOptions.find(item => item.environmentId === selectedSandboxEnvironmentId)
  const machineOffline = selectedMachine?.status === "offline"
  const machineReferenceAvailable = sandboxSourceAvailable && Boolean(selectedMachine && !machineOffline && machineReferencePath)
  const canReferenceFiles = referenceSourcesAvailable && workspaces.length > 0 && sources?.find(source => source.source === "workspace")?.enabled !== false
  const referenceSource = (preferredReferenceSource === "files" && !canReferenceFiles) || (preferredReferenceSource === "machine" && !machineReferenceAvailable)
    ? canReferenceFiles ? "files" : machineReferenceAvailable ? "machine" : "conversations"
    : preferredReferenceSource
  const editable = !isSubmittingInput && !inputDisabledReason
  const canInsertReference = editable && !!accessToken && (canReferenceFiles || machineReferenceAvailable || conversations.length > 0)
  const canAttachImage = editable && Boolean(onImageFiles) && imageCount < 4
  const canAttachFile = editable && Boolean(onAttachmentFiles)
  const canOpenAttachments = editable && (canAttachImage || canAttachFile || Boolean(accessToken && referenceCatalogSessionId && workspaces.length))
  const [commandMenu, setCommandMenu] = React.useState<{ scope: string; source: "plus" | "slash" } | null>(null)
  const commandList = React.useId()
  const [selectedCommandId, setSelectedCommandId] = React.useState<string | null>(null)
  const [runCatalogScope, setRunCatalogScope] = React.useState<string | null>(null)
  const slash = hasSkillReferences ? undefined : commandQuery(draft.text)
  const commandSource = editable && commandMenu?.scope === commandScope ? commandMenu.source : null
  const showCommands = commandSource === "plus" || (commandSource === "slash" && slash !== undefined)
  const providerId = selectedMachine?.providerId
  const catalogWanted = showCommands || runCatalogScope === commandScope
  React.useLayoutEffect(() => {
    setCommandMenu(null)
    setRunCatalogScope(null)
  }, [commandScope])
  React.useLayoutEffect(() => {
    setAttachmentScope(null)
    attachmentAttempts.clear()
  }, [attachmentAttempts, attachmentOwner])
  React.useEffect(() => {
    onCatalogOpenChange?.(catalogWanted)
    return () => { if (catalogWanted) onCatalogOpenChange?.(false) }
  }, [catalogWanted, onCatalogOpenChange])

  const commands: ComposerCommand[] = !showCommands && slash === undefined ? [] : [
    { id: "files", group: "add", icon: FileTextIcon, label: t("chat.composer.insertReference"), run: canInsertReference ? fromSlash => {
      if (fromSlash) openReferenceMenu("", 0, 0)
      else openReferenceMenu()
    } : undefined },
    { id: "goal", group: "add", icon: TargetIcon, label: t("goal.title"), description: t("goal.description"),
      run: accessToken ? fromSlash => insertDraftCommand("goal", GOAL_COMMAND_PREFIX, fromSlash) : undefined },
    { id: "plan", group: "add", icon: FileTextIcon, label: t("planning.mode"), description: t("planning.description"),
      run: accessToken ? fromSlash => insertDraftCommand("plan", PLAN_COMMAND_PREFIX, fromSlash) : undefined },
    { id: "attach", group: "add", icon: FileTextIcon, label: t("fileAttachments.add"),
      run: canOpenAttachments ? () => {
        if (accessToken && referenceCatalogSessionId) setAttachmentScope(attachmentOwner)
        else openDevicePicker()
      } : undefined },
    { id: "compact", group: "commands", icon: CircleDashedIcon, label: t("chat.composer.command.compact"),
      description: t("chat.composer.commandDescription.compact"), run: onCompact },
    { id: "settings", group: "commands", icon: SlidersHorizontalIcon, label: t("chat.composer.runSettings"),
      description: t("chat.composer.commandDescription.settings"), run: () => runSettingsRef.current?.open() },
    { id: "model", group: "commands", icon: DatabaseIcon, label: t("chat.composer.command.model"),
      description: t("chat.composer.commandDescription.model"), run: () => modelPickerRef.current?.openOptions() },
    { id: "trace", group: "commands", icon: ListTreeIcon, label: t("chat.composer.command.trace"),
      description: t("chat.composer.commandDescription.trace"), run: onOpenTrajectory },
    { id: "stop", group: "commands", icon: SquareIcon, label: t("chat.composer.command.stop"), run: canStop ? onStop : undefined },
    { id: "export", group: "commands", icon: FileTextIcon, label: t("conversationExport.markdown"), run: onExportConversation },
    { id: "feedback", group: "commands", icon: FileTextIcon, label: t("conversationFeedback.title"), run: onConversationFeedback },
    { id: "permission", group: "commands", icon: SlidersHorizontalIcon, label: t("toolPermissions.label"), run: conversationPermissions ? () => permissionRef.current?.open() : undefined },
    { id: "resume", group: "commands", icon: RotateCcwIcon, label: t("chat.composer.command.resume"),
      run: canResumePreInputQueue && pendingQueueAction === "idle" ? onResumePreInputQueue : undefined },
  ]
  if (showCommands && capabilityCatalogStatus === "ready" && capabilitySkills) {
    for (const skill of capabilitySkills) {
      const reference = makeSkillReference(skill.key.provider_id, skill.key.capability_id, skill.name)
      if (!reference) continue
      commands.push({ id: reference.token, group: "skills", icon: BookOpenIcon,
        label: skill.name, description: skill.description, run: fromSlash => addSkillReference(reference, fromSlash) })
    }
  }
  const slashMatches = slash === undefined ? [] : commands.filter(command =>
    command.label.toLocaleLowerCase().includes(slash) || (command.group !== "skills" && command.id.startsWith(slash))
    || (command.id === "attach" && (slash === "upload" || slash === "image")))
  const isCommand = slash !== undefined && slashMatches.length > 0
  const commandRows = commandSource === "plus" ? commands.filter(command => command.run) :
    slashMatches.filter(command => command.run || (slash && (command.id === slash || command.id === selectedCommandId)))
  const selectableCommands = commandRows.filter(command => command.run)
  const activeCommand = commandRows.find(command => command.id === (selectedCommandId ?? slash)) ?? selectableCommands[0]
  const skillsLoading = Boolean(accessToken && (capabilityCatalogStatus === "idle" || capabilityCatalogStatus === "loading"))
  const blocksSend = isCommand || commandSource === "plus" || (showCommands && skillsLoading)
  const selectedModel = modelProfiles.find(model => model.id === selectedModelProfileId)
  const supportsImageInput = Boolean(selectedModel && (selectedModel.supports_vision || auxiliaryVisionAvailable))

  const directory = draftDirectory?.options.find(item => item.id === draftDirectory.value)
  const inactiveDirectory = directory && directory.environment_id !== selectedSandboxEnvironmentId
  const directoryMachine = inactiveDirectory ? sandboxOptions.find(option => option.environmentId === directory.environment_id) : null
  const directories = draftDirectory?.options
  const directoryOptions = React.useMemo<ComposerSingleSelectOption[]>(() => {
    if (!directories) return []
    const machines = new Map(sandboxOptions.map(option => [option.environmentId, option.label]))
    return [
      { value: "", label: t("sidebarDirectory.default") },
      { value: "__browse__", label: t("sidebarDirectory.browse") },
      ...directories.map(item => {
        const machine = machines.get(item.environment_id)
        const path = item.path === "." ? t("sidebarDirectory.root") : item.path
        const details = machine ? `${machine} · ${path}` : path
        return {
          value: item.id,
          label: item.title,
          searchText: details,
          supportingContent: <span className="truncate" title={details}>{details}</span>,
        }
      }),
    ]
  }, [directories, sandboxOptions, t])
  const sandboxPickerOptions = React.useMemo<ComposerSingleSelectOption[]>(
    () => [
      ...(selectedSandboxEnvironmentId && !sandboxOptions.some(option => option.environmentId === selectedSandboxEnvironmentId) ? [{ value: selectedSandboxEnvironmentId, disabled: true, label: t(isSandboxCatalogLoaded ? "interaction.unavailableEnvironment" : "chat.composer.sandboxUnconfirmed") }] : []),
      {
        value: "__disabled__",
        label: t("chat.composer.noSandbox"),
        searchText: t("chat.composer.noSandboxDescription"),
        description: t("chat.composer.noSandboxDescription"),
      },
      ...sandboxOptions.map((option) => ({
        value: option.environmentId,
        label: option.label,
        detailLabel: option.status === "offline"
          ? [option.label, t("chat.composer.sandboxStatus.offline"), option.inactiveLastSeen].filter(Boolean).join(" · ") : undefined,
        searchOnly: Boolean(option.inactiveLastSeen),
        searchText: option.status,
        trailingContent: <StatusBadge status={option.status}
          label={t(`chat.composer.sandboxStatus.${option.status}`, { defaultValue: option.status })}
          className="h-auto gap-1 border-0 bg-transparent p-0 text-[11px] font-normal [&>span]:mr-0" />,
        supportingContent: option.inactiveLastSeen,
      })),
    ],
    [sandboxOptions, selectedSandboxEnvironmentId, isSandboxCatalogLoaded, t]
  )

  // These menus depend on the session and its catalogs, never on the typed text or caret.
  const switchingDirectory = !!(draftDirectory?.saving || draftDirectory?.onVerify)
  const lockMachine = switchingDirectory || retrySend
  const lockDirectory = isSubmittingInput || draftDirectory?.locked
  const sandboxPicker = React.useMemo(() => (
    <div className="chat-composer-sandbox min-w-14 max-w-48 flex-initial">
      <ComposerSingleSelect
        key={draftScope}
        value={selectedSandboxEnvironmentId || "__disabled__"}
        options={sandboxPickerOptions}
        disabled={lockMachine}
        icon={machineOffline ? <WifiOffIcon className="size-4 shrink-0 text-amber-700 dark:text-amber-400" /> : <BoxIcon className="size-4 shrink-0" />}
        label={t("chat.composer.sandboxPickerLabel")}
        placeholder={t("chat.composer.sandbox")}
        emptyLabel={t("chat.composer.noMatchingSandboxes")}
        searchPlaceholder={t("chat.composer.sandboxSearch")}
        loading={isRefreshingSandboxOptions}
        loadingLabel={t("chat.composer.sandboxSyncing")}
        error={sandboxCatalogError}
        onRetry={onSandboxOptionsRefresh}
        retryLabel={t("common.retry")}
        onOpenChange={open => { if (open) onSandboxOptionsRefresh() }}
        onValueChange={value => onSandboxEnvironmentChange(value === "__disabled__" ? "" : value)}
        backLabel={t("chat.composer.sandboxPickerLabel")}
        secondaryChoice={draftDirectory && {
          label: t("chat.composer.workingDirectory"),
          value: draftDirectory.missing ? "__missing__" : draftDirectory.value,
          options: directoryOptions,
          onValueChange: draftDirectory.onChange,
          inline: {
            icon: <FolderIcon className="size-3.5 shrink-0" aria-hidden />,
            placeholder: t(draftDirectory.missing ? "sidebarDirectory.missing" : "sidebarDirectory.default"),
            emptyLabel: t("chat.composer.noMatchingWorkingDirectories"),
            searchPlaceholder: t("chat.composer.searchWorkingDirectories"),
            disabled: lockDirectory,
          },
        }}
        className="chat-composer-choice px-1 @[480px]/chat-composer:px-2"
      />
    </div>
  ), [
    draftScope, selectedSandboxEnvironmentId, sandboxPickerOptions, t, isRefreshingSandboxOptions, lockMachine,
    draftDirectory, directoryOptions, lockDirectory, machineOffline,
    sandboxCatalogError, onSandboxOptionsRefresh, onSandboxEnvironmentChange,
  ])
  const runSettings = React.useMemo(() => (
    <ComposerRunSettings
      key={`run-settings:${scope}`}
      ref={runSettingsRef}
      pluginHint={draftReadOnly ? "readOnlyDraft"
        : accessToken && referenceCatalogSessionId && !selectedSandboxEnvironmentId ? "needMachine" : undefined}
      delegationScope={accessToken && referenceCatalogSessionId && providerId
        ? { token: accessToken, session: referenceCatalogSessionId, providerId } : undefined}
      capabilityExposureSelection={capabilityExposureSelection}
      capabilityExposurePolicy={capabilityExposurePolicy}
      capabilityExposureDraftStatus={capabilityExposureDraftStatus}
      capabilityCatalog={capabilityCatalog} capabilitySkills={capabilitySkills} onCatalogOpenChange={open => setRunCatalogScope(open ? commandScope : null)}
      capabilityCatalogStatus={capabilityCatalogStatus}
      onCapabilityCatalogRefresh={onCapabilityCatalogRefresh}
      onCapabilityExposureChange={onCapabilityExposureChange}
      onCapabilityExposureDraftRefresh={onCapabilityExposureDraftRefresh}
      agentIterationRequested={agentIterationRequested}
      agentIterationMode={agentIterationMode}
      isAgentIterationLoading={isAgentIterationLoading}
      agentIterationUnavailableReason={agentIterationUnavailableReason}
      onAgentIterationChange={onAgentIterationChange}
    />
  ), [
    scope, draftReadOnly, accessToken, referenceCatalogSessionId, selectedSandboxEnvironmentId, providerId,
    capabilityExposureSelection, capabilityExposurePolicy, capabilityExposureDraftStatus, capabilityCatalog,
    capabilitySkills, commandScope, capabilityCatalogStatus, onCapabilityCatalogRefresh,
    onCapabilityExposureChange, onCapabilityExposureDraftRefresh, agentIterationRequested, agentIterationMode,
    isAgentIterationLoading, agentIterationUnavailableReason, onAgentIterationChange,
  ])
  const modelPicker = React.useMemo(() => (
    <div className="chat-composer-model ms-auto min-w-14 max-w-64 flex-initial">
      <ModelProfileSelect
        ref={modelPickerRef}
        disabled={lockMachine}
        value={selectedModelProfileId}
        profiles={modelProfiles}
        loaded={isModelCatalogLoaded}
        loading={isModelCatalogLoading}
        error={modelCatalogError}
        onRefresh={onModelCatalogRefresh}
        onValueChange={onModelProfileChange}
        reasoningEffort={selectedReasoningEffort}
        onReasoningEffortChange={effort => onModelProfileChange(selectedModelProfileId, effort)}
        className="chat-composer-choice px-1 @[480px]/chat-composer:px-2"
      />
    </div>
  ), [
    selectedModelProfileId, modelProfiles, isModelCatalogLoaded, isModelCatalogLoading, modelCatalogError, lockMachine,
    onModelCatalogRefresh, onModelProfileChange, selectedReasoningEffort,
  ])

  const queuedItems = React.useMemo(() => preInputQueue.filter(item => !item.inTimeline)
    .map(item => ({ ...item, preview: chatInputPreview(item.content, unnamedSkill) })), [preInputQueue, unnamedSkill])
  const isActionPending = (status?: PreInputQueueItem["status"]) =>
    status === "promoting" || status === "deleting"
  function updateText(value: string, position: number, skills?: SkillReferenceRange[]) {
    if (!rich && draftAtoms(value).length) {
      setInlineOwner({ scope: editorIdentity, initial: { before: draft.text, skills: draft.skillReferences, at: cursor } })
      focusComposer(position)
    }
    recalled.current = null
    const next = skills ? { ...draft, text: value, skillReferences: skills } : applyChatInputEdit(draft, value, position)
    onComposerChange(joinChatInput(next))
    setCursor(position)
    setSelectedCommandId(null)
    setMenuScope(fileMentionAt(value, position) ? draftScope : null)
    setCommandMenu(!next.skillReferences.length && commandQuery(value) !== undefined ? { scope: commandScope, source: "slash" } : null)
  }
  function selection() {
    const textarea = textareaRef.current
    return inlineRef.current?.selection() ?? {
      from: textarea?.selectionStart ?? draft.text.length,
      to: textarea?.selectionEnd ?? draft.text.length,
    }
  }
  function focusComposer(position: number, onlyIfUnfocused = false) {
    const owner = { scope: draftScope, position }
    pendingFocus.current = owner
    const host = editorHost.current
    window.requestAnimationFrame(() => {
      if (pendingFocus.current !== owner || !host?.isConnected || editorHost.current !== host) return
      pendingFocus.current = null
      if (onlyIfUnfocused && document.activeElement !== document.body) return
      if (inlineRef.current) inlineRef.current.focus(position)
      else {
        textareaRef.current?.focus()
        textareaRef.current?.setSelectionRange(position, position)
      }
    })
  }
  React.useImperativeHandle(quoteTarget, () => ({
    insert(text) {
      if (!editable || !text.trim() || composing.current || inlineRef.current?.composing()) return false
      const caret = selection().to
      const skill = draft.skillReferences.find(item => item.start < caret && item.end > caret)
      const at = skill?.end ?? caret
      const insertion = quoteBlock(text) + " "
      const next = replaceChatInputRange(draft, at, at, insertion)
      if (!rich) setInlineOwner({ scope: editorIdentity, initial: { before: draft.text, skills: draft.skillReferences, at } })
      onComposerChange(joinChatInput(next))
      setSelectedCommandId(null)
      setMenuScope(null)
      setCommandMenu(null)
      recalled.current = null
      setCursor(at + insertion.length)
      focusComposer(at + insertion.length)
      return true
    },
  }))
  function insertDraftCommand(id: "goal" | "plan", prefix: RegExp, fromSlash: boolean) {
    const replaceQuery = fromSlash || (slash !== undefined && id.startsWith(slash))
    if (replaceQuery || !prefix.test(draft.text)) {
      const next = replaceChatInputRange(draft, 0, replaceQuery ? draft.text.length : 0, "/" + id + " ")
      onComposerChange(joinChatInput(next))
      setMenuScope(null)
      setCursor(next.text.length)
      focusComposer(next.text.length)
      return
    }
    focusComposer(draft.text.length)
  }
  function openReferenceMenu(text = draft.text, start = selection().from,
    end = selection().to) {
    if (!canInsertReference) return
    const lead = start > 0 && !/\s/u.test(text.charAt(start - 1)) ? " @" : "@"
    const position = start + lead.length
    setReferenceSource(canReferenceFiles ? "files" : machineReferenceAvailable ? "machine" : "conversations")
    updateText(text.slice(0, start) + lead + text.slice(end), position)
    focusComposer(position)
  }
  function addSkillReference(reference: SkillReference, fromSlash: boolean) {
    const start = fromSlash ? 0 : selection().to
    const end = fromSlash ? draft.text.length : start
    const lead = /\S/u.test(draft.text.charAt(start - 1)) ? " " : ""
    const label = "/" + (reference.name || unnamedSkill)
    const insertion = lead + label + " "
    const next = replaceChatInputRange(draft, start, end, insertion, [{
      ...reference, start: lead.length, end: lead.length + label.length,
    }])
    const position = start + insertion.length
    onComposerChange(joinChatInput(next))
    setCursor(position)
    focusComposer(position)
  }
  function changeCommandMenu(open: boolean) {
    setCommandMenu(open && editable ? { scope: commandScope, source: "plus" } : null)
    setSelectedCommandId(null)
    if (open && editable) {
      setMenuScope(null)
      if (inlineRef.current) inlineRef.current.focus()
      else textareaRef.current?.focus({ preventScroll: true })
    }
  }
  function runCommand(id: string) {
    const command = commandRows.find(item => item.id === id)
    if (!showCommands || !command?.run) return
    const fromSlash = commandSource === "slash"
    if (command.run(fromSlash) === false) return
    changeCommandMenu(false)
    if (fromSlash && command.group !== "skills" && !["files", "goal", "plan"].includes(command.id)) updateText("", 0)
  }
  function addFileReferences(references: WorkspaceFileReference[], editedDraft: typeof draft, position: number) {
    if (!editable) return
    const merged = mergeReferences(draft.fileReferences, references.filter(ref => !attachedImages.some(image => referenceMatchesImage(ref, image))))
    if (merged.length > MAX_FILE_REFERENCES) { notify.error({ title: t("fileReferences.limit") }); return }
    onComposerChange(joinChatInput({ ...editedDraft, fileReferences: merged }))
    setMenuScope(null)
    setCommandMenu(null)
    setCursor(position)
    focusComposer(position)
  }
  React.useLayoutEffect(() => {
    function receive(event: Event) {
      const data = (event as CustomEvent<AddFileRequest>).detail
      const current = getConversationSelectionIdentity?.()
      if (editable && current && data.sessionId === current.sessionId && data.version === current.version) {
        event.preventDefault()
        addFileReferences([data.file], draft, draft.text.length)
      }
    }
    window.addEventListener(ADD_WORKSPACE_REFERENCE, receive)
    return () => window.removeEventListener(ADD_WORKSPACE_REFERENCE, receive)
  })
  function selectReference(reference: WorkspaceFileReference) {
    if (!trigger) return
    addFileReferences([reference], replaceChatInputRange(draft, trigger.start, trigger.end, ""), trigger.start)
  }
  function handleComposerKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    const guarded = composition.current?.guards(event.nativeEvent)
    if (event.defaultPrevented || composing.current || inlineRef.current?.composing() || event.nativeEvent.isComposing || event.keyCode === 229) return
    // Active composition owns Escape. After compositionend the next Escape
    // dismisses the menu, even if no keyup separated it from the IME.
    if (!editable || (guarded && event.key !== "Escape")) {
      if (event.key === "Enter") event.preventDefault()
      return
    }
    if (event.key === "Enter" && event.repeat) { event.preventDefault(); return }
    if (showFileMenu) {
      if (event.key === "Escape") { event.preventDefault(); setMenuScope(null); return }
      if (referenceSource !== "conversations" && menuRef.current?.keyDown(event)) { event.preventDefault(); return }
      // Loading/empty menus must never accidentally submit on selection keys.
      if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); return }
    }
    if (showCommands) {
      if (event.key === "Escape" || (event.key === "Tab" && event.shiftKey)) {
        event.preventDefault()
        changeCommandMenu(false)
        return
      }
      const unmodified = !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
      if (unmodified && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault()
        const length = selectableCommands.length
        if (length) {
          const index = selectableCommands.findIndex(command => command === activeCommand)
          const next = event.key === "ArrowDown" ? (index + 1) % length : (Math.max(0, index) + length - 1) % length
          setSelectedCommandId(selectableCommands[next].id)
        }
        return
      }
      if ((event.key === "Enter" && !event.shiftKey && blocksSend) || (event.key === "Tab" && unmodified && activeCommand?.run)) {
        event.preventDefault()
        if (unmodified && activeCommand) runCommand(activeCommand.id)
        return
      }
    }
    if (editable && !showFileMenu && !showCommands && !fileAttachments && imageCount === 0 &&
        !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.repeat) {
      const { from: selectionStart, to: selectionEnd } = selection()
      if (selectionStart === selectionEnd) {
        if (event.key === "ArrowUp" && !composer && historicalInput) {
          event.preventDefault()
          onComposerChange(historicalInput)
          recalled.current = { scope: editorIdentity, text: historicalInput }
          setCursor(historicalInput.length)
          focusComposer(historicalInput.length)
          return
        }
        if (event.key === "ArrowDown" && selectionEnd === draft.text.length &&
            recalled.current?.scope === editorIdentity && recalled.current.text === composer) {
          event.preventDefault()
          updateText("", 0)
          focusComposer(0)
          return
        }
      }
    }
    if (blocksSend && event.key === "Enter" && !event.shiftKey) { event.preventDefault(); return }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey
        && !event.nativeEvent.isComposing && !composer.trim() && imageCount === 0 && !sendDisabledReason
        && canGuideQueue && pendingQueueAction === "idle") {
      event.preventDefault()
      onGuideWaitingInputs?.()
      return
    }
    onComposerKeyDown(event)
  }
  function handleReferencePaste(event: React.ClipboardEvent<HTMLElement>) {
    if (!editable) return
    const pasted = splitChatInput(event.clipboardData.getData("text/plain"), unnamedSkill)
    if (!pasted.fileReferences.length && !pasted.skillReferences.length) return
    event.preventDefault()
    event.stopPropagation()
    const { from: start, to: end } = selection()
    const next = replaceChatInputRange(draft, start, end, pasted.text, pasted.skillReferences)
    addFileReferences(pasted.fileReferences, next, start + pasted.text.length)
  }

  const firstHoldReason = queuedItems[0]?.holdReason
  const displayedHoldReason = pendingQueueHoldReason ?? (
    firstHoldReason && queuedItems.every(item => item.holdReason === firstHoldReason) ? firstHoldReason : null
  )
  const canGuideQueue = canPromoteToGuided && !!onGuideWaitingInputs && !displayedHoldReason
    && queuedItems.some(item => item.id.startsWith("db-") && item.status === "queued")

  function openDevicePicker() {
    const input = imageInputRef.current
    if (!input) return
    input.accept = canAttachFile ? "" : "image/png,image/jpeg,image/webp"
    input.click()
  }

  function addSelectedFiles(files: File[]) {
    if (!canAttachFile) { if (canAttachImage) onImageFiles?.(files); return }
    const nativeImage = (file: File) => canAttachImage && ["image/png", "image/jpeg", "image/webp"].includes(file.type)
    const images = files.filter(nativeImage)
    const documents = files.filter(file => !nativeImage(file))
    if (images.length) onImageFiles?.(images)
    if (documents.length) onAttachmentFiles?.(documents)
  }

  return (
    <SidebarFooter
      className="@container/chat-composer w-full p-0"
    >
      {queuedItems.length > 0 ? (
        <div className="mb-1.5 space-y-1.5">
          <div className="flex min-h-6 items-center justify-between gap-2 px-1 text-[11px] font-medium text-muted-foreground">
            <div className="flex min-w-0 items-center gap-1.5">
              <GripVerticalIcon className="size-3 shrink-0" />
              <span className="shrink-0">
                {t(displayedHoldReason ? "chat.composer.heldInputs" : "chat.composer.queue", { count: queuedItems.length })}
              </span>
              {displayedHoldReason ? (
                <span className="truncate text-amber-700 dark:text-amber-400">
                  {t(pendingHoldReasonKey(displayedHoldReason, blockedPreInputErrorCode))}
                </span>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {canGuideQueue && <Button type="button" size="sm" variant="ghost" className="h-6 rounded-md px-1.5 text-[11px]"
                disabled={pendingQueueAction !== "idle"} onClick={onGuideWaitingInputs}>{t("guidedQueue.all")}</Button>}
              {canResumePreInputQueue ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 gap-1 rounded-md px-1.5 text-[11px] text-amber-700 hover:bg-amber-100 hover:text-amber-800 dark:text-amber-400"
                  onClick={onResumePreInputQueue}
                  disabled={pendingQueueAction !== "idle"}
                >
                  {pendingQueueAction === "resuming" ? (
                    <LoaderCircleIcon className="size-3 animate-spin" />
                  ) : (
                    <RotateCcwIcon className="size-3" />
                  )}
                  {t(pendingQueueHoldReason === "outcome_unknown" ? "chat.composer.retryUnknown" : "chat.composer.resumeQueue")}
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 gap-1 rounded-md px-1.5 text-[11px] hover:bg-destructive/10 hover:text-destructive"
                onClick={onClearPreInputQueue}
                disabled={pendingQueueAction !== "idle"}
              >
                {pendingQueueAction === "clearing" ? (
                  <LoaderCircleIcon className="size-3 animate-spin" />
                ) : (
                  <Trash2Icon className="size-3" />
                )}
                {t("chat.composer.clearQueue")}
              </Button>
            </div>
          </div>
          <div className="max-h-[140px] space-y-1 overflow-y-auto rounded-xl border border-sidebar-border bg-sidebar-accent/30 p-1.5">
            {queuedItems.map((item) => {
              const preview = item.preview
              return <div
                key={item.id}
                className="flex items-start gap-1.5 rounded-lg bg-background px-2.5 py-2 text-[13px] leading-snug shadow-sm"
              >
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-foreground/80">
                  {item.holdReason && item.holdReason !== displayedHoldReason ? <span className="mb-1 block text-xs text-amber-700 dark:text-amber-400">{t(pendingHoldReasonKey(item.holdReason))}</span> : null}
                  {item.status === "promoting" ? t("chat.composer.promoting") : ""}
                  {item.status === "deleting" ? t("chat.composer.deleting") : ""}
                  <QuotedText text={preview} render={part => part.length > 100 ? part.slice(0, 100) + "…" : part} />
                </span>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-6 rounded-md text-muted-foreground hover:bg-emerald-100 hover:text-emerald-700"
                    title={
                      canPromoteToGuided
                        ? t("chat.composer.promoteTitle")
                        : t("chat.composer.promoteUnavailable")
                    }
                    onClick={() => onPromoteToGuided(item.id)}
                    disabled={
                      !canPromoteToGuided || Boolean(item.holdReason) || isActionPending(item.status)
                    }
                  >
                    <SendHorizontalIcon className="size-3" />
                    <span className="sr-only">{t("chat.composer.promote")}</span>
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-6 rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    title={t("chat.composer.deleteFromQueue")}
                    onClick={() => onDeleteFromQueue(item.id)}
                    disabled={isActionPending(item.status)}
                  >
                    <XIcon className="size-3" />
                    <span className="sr-only">{t("chat.composer.delete")}</span>
                  </Button>
                </div>
              </div>
            })}
          </div>
        </div>
      ) : null}

      <form
        onDragOver={(event) => { if (editable && (onImageFiles || onAttachmentFiles) && event.dataTransfer.types.includes("Files")) event.preventDefault() }}
        onDropCapture={(event) => {
          if (!editable || (!onImageFiles && !onAttachmentFiles) || !event.dataTransfer.files.length) return
          event.preventDefault()
          event.stopPropagation()
          addSelectedFiles(Array.from(event.dataTransfer.files))
        }}
        onPasteCapture={(event) => { const files = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith("image/")); if (editable && onImageFiles && files.length) { event.preventDefault(); event.stopPropagation(); onImageFiles(files) } }}
        className="space-y-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          if (!inputDisabledReason && (retrySend || (!blocksSend && !sendDisabledReason))) onSend()
        }}
      >
        {imageCount > 0 && selectedModel && !selectedModel.supports_vision && auxiliaryVisionAvailable ? <Notice>{t("images.auxiliaryHint")}</Notice> : null}
        {imageCount > 0 && !supportsImageInput ? <Notice tone="warning">{t("images.visionRequired")}</Notice> : null}
        {inputDisabledReason && <Notice>{inputDisabledReason}</Notice>}

        {showFileMenu && referenceSourcesLoading && <p role="status" className="px-2 text-sm text-muted-foreground">{t("common.loading")}</p>}
        {showFileMenu && referenceCatalog.state === "error" && <div className="flex items-center gap-2 px-2 text-sm text-muted-foreground">
          <span role="status">{t("workbenchPlugins.sourcesUnavailable")}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => void referenceCatalog.reload()}>{t("common.retry")}</Button>
        </div>}
        {showFileMenu && trigger && !referenceSourcesLoading && <div className="flex gap-2 px-2">
          {canReferenceFiles && <Button type="button" variant={referenceSource === "files" ? "secondary" : "ghost"} size="sm" onClick={() => setReferenceSource("files")}>{t("workbench.files")}</Button>}
          {machineReferenceAvailable && <Button type="button" variant={referenceSource === "machine" ? "secondary" : "ghost"} size="sm" onClick={() => setReferenceSource("machine")}>{t("fileBrowser.machines")}</Button>}
          <Button type="button" size="sm" variant={referenceSource === "conversations" ? "secondary" : "ghost"} onClick={() => setReferenceSource("conversations")}>{t("workbench.conversations")}</Button>
        </div>}
        {showFileMenu && trigger && !referenceSourcesLoading && referenceSource === "conversations" && <ConversationReferenceMenu conversations={conversations} query={trigger.query} select={(id, label) => {
          const link = "[" + label.replace(/[[\]\r\n]/g, " ") + "](conversation://" + id + ") "
          addFileReferences([], replaceChatInputRange(draft, trigger.start, trigger.end, link), trigger.start + link.length)
        }} />}
        {showFileMenu && !referenceSourcesLoading && referenceSource === "files" && canReferenceFiles && <WorkspaceFileMenu key={scope} ref={menuRef} accessToken={accessToken!} workspaces={workspaces} currentWorkspaceId={currentWorkspaceId} query={trigger?.query ?? ""} onSelect={selectReference} />}
        {showFileMenu && trigger && !referenceSourcesLoading && referenceSource === "machine" && machineReferenceAvailable && <MachineReferenceMenu
          key={`${scope}/${selectedSandboxEnvironmentId}/${machineReferencePath}`} token={accessToken!} ref={menuRef}
          environment={selectedSandboxEnvironmentId} initialPath={machineReferencePath!} query={trigger.query} onSelect={target => {
            const label = target.path.replace(/[[\]\\\r\n]/g, " ")
            const address = fileAddress(target).replaceAll("(", "%28").replaceAll(")", "%29")
            const link = `[${label}](${address}) `
            addFileReferences([], replaceChatInputRange(draft, trigger.start, trigger.end, link), trigger.start + link.length)
          }} />}
        {draftDirectory && (switchingDirectory || draftDirectory.missing || (inactiveDirectory && isSandboxCatalogLoaded)) && (
          <div role={draftDirectory.onVerify ? "alert" : "status"} title={directory?.path}
            className="flex max-w-full flex-wrap items-center gap-1 px-1.5 text-xs wrap-anywhere text-muted-foreground">
            {draftDirectory.saving ? t("sidebarDirectory.switching")
              : draftDirectory.onVerify ? <>
                {t("sidebarDirectory.unconfirmed")}
                <Button type="button" size="sm" variant="outline" onClick={draftDirectory.onVerify}>{t("sidebarDirectory.verify")}</Button>
              </> : draftDirectory.missing ? t("sidebarDirectory.missing")
              : directory && directoryMachine ? <>
                {t("sidebarDirectory.differentMachine", { machine: directoryMachine.label })}
                <Button type="button" size="sm" variant="outline" className="min-w-0 max-w-full text-xs"
                  disabled={lockDirectory} onClick={() => draftDirectory.onChange(directory.id)}>
                  <span className="truncate">{t("sidebarDirectory.useMachine", { machine: directoryMachine.label })}</span>
                </Button>
              </> : t("sidebarDirectory.noMachine")}
          </div>
        )}
        <ImageFileInput key={`image-input:${draftScope}`} ref={imageInputRef} onFiles={canAttachImage || canAttachFile ? addSelectedFiles : undefined} />
        {attachmentOpen && accessToken && referenceCatalogSessionId && <ComposerAttachmentPicker
          key={attachmentOwner} token={accessToken} session={referenceCatalogSessionId}
          workspace={currentWorkspaceId} workspaces={workspaces} browseWorkspace={canReferenceFiles}
          machines={sandboxSourceAvailable ? sandboxOptions.filter(option => option.status !== "offline") : []} preferredMachine={selectedSandboxEnvironmentId}
          machinePath={machineReferencePath}
          sourcesLoading={referenceSourcesLoading || (sandboxSourceAvailable && isRefreshingSandboxOptions && !isSandboxCatalogLoaded)}
          sourceError={referenceCatalog.error ? t("common.loadFailed") : sandboxSourceAvailable ? sandboxCatalogError : null}
          reloadSources={() => { if (referenceCatalog.error) void referenceCatalog.reload(); else onSandboxOptionsRefresh() }}
          selection={getConversationSelectionIdentity} attempts={attachmentAttempts}
          openDevice={canAttachImage || canAttachFile ? openDevicePicker : undefined}
          addFile={onAttachmentReference ?? (reference => addFileReferences([reference], draft, cursor))}
          addImage={canAttachImage ? onWorkspaceImageSelect : undefined}
          close={() => setAttachmentScope(null)}
          restoreFocus={() => focusComposer(cursor)}
        />}
        {todo && <TodoPanel key={todo.run_id} runId={todo.run_id} items={todo.items} />}
        <Popover open={showCommands} onOpenChange={changeCommandMenu}>
          <PopoverAnchor asChild><InputGroup className="chat-composer-card h-auto">
          {imageCount > 0 ? <InputGroupAddon align="block-start" className="min-w-0 px-3 pt-3 pb-0">{imageAttachments}</InputGroupAddon> : null}
          {fileAttachments && <InputGroupAddon align="block-start" className="min-w-0 px-3 pt-3 pb-0">{fileAttachments}</InputGroupAddon>}
          {visibleFileReferences.length > 0 && (
            <InputGroupAddon align="block-start" className="min-w-0 px-3 pt-3 pb-0">
              <WorkspaceFileTags references={visibleFileReferences} onRemove={editable ? uri =>
                onComposerChange(joinChatInput({ ...draft, fileReferences: draft.fileReferences.filter(ref => referenceUri(ref) !== uri) })) : undefined} />
            </InputGroupAddon>
          )}
          <div ref={editorHost} key={editorIdentity} className="chat-composer-editor relative min-w-0 w-full" data-input-highlights={hasInputHighlights || undefined}>
            {pendingPlanStatus && <span className="sr-only" role="status">{pendingPlanStatus}</span>}
            {hasInputHighlights && <div ref={highlightLayerRef} aria-hidden="true" className="chat-composer-highlight-layer">
              <SkillReferenceText text={draft.text} references={draft.skillReferences} renderText={renderComposerText} />
              {showPlanHint && <span id={planHintId} className="chat-command-hint">{t("planning.placeholder")}</span>}
              {"\u200B"}
            </div>}
            {rich ? <InlineDraftEditor ref={inlineRef} text={draft.text} skills={draft.skillReferences}
              initial={inlineSeed?.initial} onClear={resumeFocus => {
                setInlineOwner(undefined)
                if (resumeFocus) focusComposer(0, true)
              }} readOnly={!editable} busy={isSubmittingInput}
              label={t("chat.composer.messageLabel")} controls={showCommands ? commandList : undefined}
              activeId={showCommands && activeCommand ? composerCommandOptionId(commandList, activeCommand.id) : undefined}
              placeholder={t(plansNextInput ? "planning.placeholder" : childConversation
                ? "sessionPanel.childPlaceholder" : "chat.composer.placeholder")}
              onChange={updateText} onCursor={setCursor} onKey={handleComposerKeyDown} onPaste={handleReferencePaste}
            /> : <InputGroupTextarea
              ref={textareaRef}
              aria-label={t("chat.composer.messageLabel")}
              aria-controls={showCommands ? commandList : undefined}
              aria-describedby={showPlanHint ? planHintId : undefined}
              aria-activedescendant={showCommands && activeCommand ? composerCommandOptionId(commandList, activeCommand.id) : undefined}
              placeholder={t(plansNextInput ? "planning.placeholder" : childConversation
                ? "sessionPanel.childPlaceholder" : "chat.composer.placeholder")}
              title={pendingPlanStatus}
              rows={1}
              value={draft.text}
              onChange={(event) => updateText(event.target.value, event.target.selectionStart)}
              onSelect={event => setCursor(event.currentTarget.selectionStart)}
              onPaste={handleReferencePaste}
              onCompositionStart={event => { composing.current = true; event.currentTarget.dataset.composing = "" }}
              onCompositionEnd={event => { composing.current = false; delete event.currentTarget.dataset.composing }}
              onKeyDown={handleComposerKeyDown}
              readOnly={isSubmittingInput || Boolean(inputDisabledReason)}
              aria-busy={isSubmittingInput}
              className="chat-composer-input relative block"
            />}
          </div>
          <InputGroupAddon
            align="block-end"
            className="cursor-default px-2 py-2"
          >
            <div className="relative flex w-full min-w-0 items-center gap-0.5 @[480px]/chat-composer:gap-1" data-composer-primary-actions>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={!editable}
                  aria-label={t("chat.composer.openCommands")}
                  title={t("chat.composer.openCommands")}
                  aria-haspopup="listbox"
                  aria-controls={showCommands ? commandList : undefined}
                  className="chat-command-trigger"
                  onMouseDown={event => event.preventDefault()}
                >
                  <PlusIcon className="size-3.5" aria-hidden />
                </Button>
              </PopoverTrigger>
              {sandboxPicker}
              {runSettings}
              {conversationPermissions && <div
                key={JSON.stringify([editorIdentity, fileReferenceScope, presentation, selectedSandboxEnvironmentId])}
                className="chat-composer-permission flex shrink-0 items-center"
              >
                {conversationPermissions(permissionRef)}
              </div>}
              {modelPicker}
              <div className="flex shrink-0 items-center gap-1">
                {canStop ? (
                  <Button
                    size="icon"
                    variant="ghost"
                    type="button"
                    className="size-8 rounded-full border border-sidebar-border bg-background text-muted-foreground shadow-none hover:bg-sidebar-accent hover:text-foreground"
                    onClick={onStop}
                    title={t("chat.composer.stop")}
                  >
                    <SquareIcon className="size-3.5 fill-current" />
                    <span className="sr-only">{t("chat.composer.stop")}</span>
                  </Button>
                ) : null}

                {(!canStop || Boolean(composer.trim()) || imageCount > 0 || isSubmittingInput || retrySend) && <InputGroupButton
                  type="submit"
                  size="icon-sm"
                  className="chat-composer-send rounded-full"
                  data-queueing={isSending || undefined}
                  data-submitting={isSubmittingInput || undefined}
                  disabled={isSubmittingInput || Boolean(inputDisabledReason) || (!retrySend && (blocksSend ||
                    Boolean(sendDisabledReason) || (!composer.trim() && imageCount === 0) || !imagesReady || (imageCount > 0 && !supportsImageInput)))}
                  title={retrySend ? t("chat.gateway.retryPendingInput") : sendDisabledReason ?? (
                    isSubmittingInput
                      ? t("chat.composer.submitting")
                      : isSending
                        ? t("chat.composer.enqueue")
                        : t("chat.composer.sendMessage")
                  )}
                >
                  {isSubmittingInput ? (
                    <LoaderCircleIcon className="motion-safe:animate-spin" />
                  ) : (
                    <ArrowUpIcon />
                  )}
                  <span className="sr-only">
                    {isSubmittingInput
                      ? t("chat.composer.submitting")
                      : retrySend
                        ? t("chat.gateway.retryPendingInput")
                        : isSending
                        ? t("chat.composer.joinQueue")
                        : t("chat.composer.send")}
                  </span>
                </InputGroupButton>}
              </div>
            </div>
          </InputGroupAddon>
          </InputGroup></PopoverAnchor>
          <ComposerCommandMenu
            id={commandList}
            commands={commandRows}
            activeId={showCommands ? activeCommand?.id : undefined}
            loading={skillsLoading}
            textarea={editorHost}
            onHighlight={setSelectedCommandId}
            onSelect={runCommand}
          />
        </Popover>
      </form>
    </SidebarFooter>
  )
}
