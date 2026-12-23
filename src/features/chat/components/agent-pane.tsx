import { InspectToolCall, ToolTrajectoryLink } from "./tool-trajectory-link"
import { AnswerFileSource, isAnswerFileLink, useAnswerFileLink } from "./answer-file-links"
import { documentTarget } from "@/app/dsh/resource-address"
import { OpenResource, DockActions } from "@/app/dsh/resource-actions"
import { ChatProcessNodes } from "./chat-process-nodes"
import type { ContextRecord } from "../model/context-records"
import { AgentReportStep } from "./agent-report-step"
import type { AgentReport } from "../model/input-progress"
import { ChatRowWindow } from "./chat-row-window"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { InfoIcon } from "lucide-react"
import { copyTextToClipboard } from "@/lib/app/clipboard"
import { ImageGallery } from "@/components/app/image-gallery"
import type { ImageReference } from "@/lib/image-reference"
import * as React from "react"
import type { ModelAttemptsByStep } from "../model/conversation-model-measurements"
import type { ConversationModelAttempt } from "@/lib/api/api-client"
import { useTranslation } from "react-i18next"
import MarkdownIt from "markdown-it"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  FRONTEND_WEB_PLUGIN_ID, DEFAULT_WEB_PLUGIN_ID,
} from "@/features/chat/web-node"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  type AgentPaneState,
  getPaneBlocks,
  type ThinkBlock,
  type ToolCallView,
} from "@/features/chat/chat-pane-state"
import { subagentToolNodeId, type AssistantEntry, type SubagentView } from "@/features/chat/gateway-chat-types"
import {
  renderSpecializedTool,
  type AgentUserInputResponse,
} from "@/features/chat/components/agent-tool-renderers"
import { ToolCallShell } from "@/features/chat/components/tool-call-shell"
import { ToolActionIcon, ToolActionLabel } from "./tool-action-label"
import { RawToolDetails, ToolDetailSections, ToolSkillCatalog } from "./tool-detail-sections"
import { WebToolResultDetails } from "./web-tool-result-details"
import { ChatProcessRowIcon } from "./chat-process-row-icon"
import {
  registerDefaultWebNodeRenderer,
  WebNodeRendererRegistry,
  WebNodeSeat,
  type WebNodeRenderer,
} from "@/features/chat/components/web-node-registry"
import { getToolCallPresentation, type TerminalCommandView } from "@/features/chat/model/tool-call-presentation"
import { parseLeadingJsonObject } from "@/features/chat/model/leading-json-object"
import { IncrementalMarkdownProjector } from "@/features/chat/runtime/incremental-markdown"
import {
  WORKSPACE_WEB_PLUGIN_ID,
  type WorkspaceArtifactReference,
} from "@/features/chat/runtime/workspace-artifacts"
import {
  WebNodeProjectionCache,
  showWorkspaceArtifactsForEntry,
  type ReasoningWebNodePayload,
  type SubagentWebNodePayload,
  type TextWebNodePayload,
  type ToolWebNodePayload,
  type UpdateWebNodePayload,
  type WorkspaceArtifactsWebNodePayload,
} from "@/features/chat/runtime/web-node-projection"
import { cn } from "@/lib/utils"
import { getCurrentLocale, i18n } from "@/lib/i18n/i18n"
import {
  sandboxPreviewExposureIdFromUrl,
  sandboxPreviewLaunchPath,
} from "@/lib/app/sandbox-preview"
import {
  BrainCircuitIcon,
  ChevronDownIcon,
  CopyIcon,
  ExternalLinkIcon,
  FileIcon,
  Globe2Icon,
  TerminalIcon,
} from "lucide-react"

type FrontendNoticePayload = { title: string; body?: string }

function subagentSummary(subagent: SubagentView) {
  const lastBlock = getPaneBlocks(subagent).at(-1)
  if (!lastBlock) return ""
  if (lastBlock.type === "tool") return subagent.tools[lastBlock.toolId]?.name ?? ""
  if (lastBlock.type === "plugin") {
    return lastBlock.node.fallback.summary ?? lastBlock.node.fallback.title
  }
  return lastBlock.content.split("\n").filter(Boolean).at(-1)?.trim() ?? ""
}

const SubagentNodeRenderer: WebNodeRenderer<SubagentWebNodePayload> = ({
  node,
  context,
}) => {
  const { subagent } = node.payload
  const [open, setOpen] = React.useState(false)
  const inspect = React.useContext(ToolTrajectoryLink)
  const inspectTool = React.useMemo(() => inspect
    ? (id: string) => inspect(subagentToolNodeId(node.nodeId, id))
    : null, [inspect, node.nodeId])
  const summary = subagentSummary(subagent)
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="group flex min-h-7 w-full min-w-0 items-center gap-2 rounded-md text-left text-xs text-foreground/62 hover:text-foreground/85 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span className="shrink-0 font-medium">
            {i18n.t("chat.messages.subtask", { name: subagent.name })}
          </span>
          {!open && summary ? (
            <span className="min-w-0 flex-1 truncate text-[11px] text-foreground/42">{summary}</span>
          ) : null}
          <span className="ml-auto shrink-0 text-[10px]">
            {subagent.status === "streaming"
              ? i18n.t("chat.messages.running")
              : i18n.t("chat.messages.completed")}
          </span>
          <ChevronDownIcon className="size-3.5 shrink-0 -rotate-90 transition-transform group-data-[state=open]:rotate-0" />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className="animated-collapsible-content mt-2 border-l border-sidebar-border/70 pl-3">
        <ToolTrajectoryLink.Provider value={inspectTool}>
          <WebNodeList
            pane={subagent}
            isStreaming={subagent.status === "streaming"}
            prefersReducedMotion={context.prefersReducedMotion}
            showWorkspaceArtifacts={context.showWorkspaceArtifacts}
          />
        </ToolTrajectoryLink.Provider>
      </CollapsibleContent>
    </Collapsible>
  )
}

function formatArtifactSize(sizeBytes: number | null) {
  if (sizeBytes === null) return null
  if (sizeBytes < 1024) return `${sizeBytes} B`
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
}

const WorkspaceArtifactCard = React.memo(function WorkspaceArtifactCard({
  artifact,
}: {
  artifact: WorkspaceArtifactReference
}) {
  useTranslation()
  const actions=React.useContext(DockActions)
  const title = artifact.path.split("/").filter(Boolean).at(-1) ?? artifact.path
  const size = formatArtifactSize(artifact.sizeBytes)
  return (
    <div data-workspace-artifact={artifact.objectId} data-workspace-version={artifact.versionId} className="chat-artifact-card flex min-w-0 items-center">
      <OpenResource
        target={documentTarget(artifact)}
        className="group flex flex-1 min-w-0 items-center gap-2.5 rounded-lg px-2.5 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="chat-artifact-icon"><FileIcon className="size-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium" title={artifact.path}>{title}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {artifact.mimeType === "text/markdown" ? i18n.t("presentation.markdown") : artifact.mimeType?.startsWith("text/") ? i18n.t("presentation.text") : title.includes(".") ? title.split(".").at(-1)?.toUpperCase() : i18n.t("presentation.file")}
            {size ? ` · ${size}` : ""}
            {!artifact.versionId && ` · ${i18n.t("chat.agent.openCurrentVersion")}`}
          </span>
        </span>
        <ExternalLinkIcon className="size-3.5 flex-none text-foreground/35 group-hover:text-foreground/60" />
      </OpenResource>
      <Popover><PopoverTrigger asChild><Button variant="ghost" size="icon-sm" className="mr-2 shrink-0" aria-label={`${i18n.t("presentation.fileDetails")}: ${title}`}><InfoIcon className="size-3.5" /></Button></PopoverTrigger>
        <PopoverContent align="end" className="w-72 max-w-[calc(100vw-2rem)] space-y-2 p-3 text-xs wrap-anywhere">
          <p>{i18n.t("presentation.fileType")}: {artifact.mimeType}</p>
          <p>{i18n.t("presentation.fileVersion")}: {artifact.versionId ?? i18n.t("chat.agent.currentVersion")}</p>
          {artifact.writeBase?.kind === "created" && <p>{i18n.t("chat.agent.fileCreated")}</p>}
          {actions && artifact.versionId && artifact.writeBase?.kind === "version" && <Button variant="link" size="sm" onClick={()=>{
            if(!artifact.versionId || artifact.writeBase?.kind!=="version")return
            const doc={kind:"document" as const,workspace:artifact.workspaceId,object:artifact.objectId}
            actions.compare({...doc,version:artifact.writeBase.versionId},{...doc,version:artifact.versionId})
          }}>{i18n.t("workbench.compare")}</Button>}
          {artifact.writeBase?.kind === "version" && (
            <OpenResource className="underline" target={documentTarget({ ...artifact, versionId: artifact.writeBase.versionId })}>
              {i18n.t("chat.agent.openPreviousVersion")}
            </OpenResource>
          )}
        </PopoverContent>
      </Popover>
    </div>
  )
})

const WorkspaceArtifactOverflow = React.memo(function WorkspaceArtifactOverflow({
  artifacts,
}: {
  artifacts: WorkspaceArtifactReference[]
}) {
  const [open, setOpen] = React.useState(false)
  return (
    <details
      className="rounded-lg border border-border/50 px-2.5 py-1.5 text-xs text-foreground/55"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {i18n.t("chat.agent.moreArtifacts", { count: artifacts.length })}
      </summary>
      {open ? (
        <div className="mt-2 grid min-w-0 gap-1.5 sm:grid-cols-2">
          {artifacts.map((artifact) => (
            <WorkspaceArtifactCard key={artifact.artifactId} artifact={artifact} />
          ))}
        </div>
      ) : null}
    </details>
  )
})

const WorkspaceArtifactsRenderer: WebNodeRenderer<WorkspaceArtifactsWebNodePayload> = ({
  node,
}) => {
  const { t } = useTranslation()
  const visible = node.payload.artifacts.slice(0, 4)
  const overflow = node.payload.artifacts.slice(4)
  const changes = node.payload.changes ?? []
  const [showChanges, setShowChanges] = React.useState(false)
  return (
    <section className="space-y-1.5" aria-label={t("chat.agent.workspaceArtifacts")}>
      <div className={cn("grid min-w-0 gap-1.5", visible.length > 1 && "@[640px]/chat-conversation:grid-cols-2")}>
        {visible.map((artifact) => (
          <WorkspaceArtifactCard key={artifact.artifactId} artifact={artifact} />
        ))}
      </div>
      {overflow.length ? (
        <WorkspaceArtifactOverflow artifacts={overflow} />
      ) : null}
      {changes.length > 0 && <details className="chat-model-attempts" onToggle={event => setShowChanges(event.currentTarget.open)}>
        <summary>{t("chat.agent.workspaceChanges", { count: changes.length })}</summary>
        {showChanges && <ul className="space-y-1.5 py-2">
          {changes.map(change => <li key={JSON.stringify([change.workspaceId, change.objectId, change.action, change.path])}
            className="flex flex-wrap gap-x-2">
            <span>{t(`chat.agent.workspaceChange.${change.action}`)}</span><span className="wrap-anywhere font-mono">{change.path}</span>
          </li>)}
        </ul>}
      </details>}
    </section>
  )
}

const markdownIt = new MarkdownIt({
  breaks: true,
  html: false,
  linkify: true,
})

markdownIt.renderer.rules.link_open = (tokens, index, options, _env, self) => {
  const href = tokens[index].attrGet("href")
  const exposureId = href ? sandboxPreviewExposureIdFromUrl(href) : null
  if (exposureId) {
    tokens[index].attrSet("data-preview-exposure", exposureId)
    tokens[index].attrSet("href", sandboxPreviewLaunchPath(exposureId))
    tokens[index].attrSet("target", "_blank")
    tokens[index].attrSet("rel", "noopener noreferrer")
  } else if (href && isAnswerFileLink(href)) {
    tokens[index].attrSet("data-answer-file", href)
    tokens[index].attrSet("href", "#")
  }

  return self.renderToken(tokens, index, options)
}

markdownIt.renderer.rules.image = (tokens, index, options, _env, self) => {
  tokens[index].attrSet("loading", "lazy")
  tokens[index].attrSet("decoding", "async")
  return self.renderToken(tokens, index, options)
}

function codeBlockShell(content: string, language: string) {
  const escapedLanguage = markdownIt.utils.escapeHtml(language || "text")
  const copyLabel = markdownIt.utils.escapeHtml(i18n.t("chat.agent.copyCode"))
  return `<div class="chat-code-block"><div class="chat-code-header"><span>${escapedLanguage}</span><button type="button" data-copy-code aria-label="${copyLabel}" title="${copyLabel}">⧉</button></div>${content}</div>`
}

const defaultFenceRenderer = markdownIt.renderer.rules.fence?.bind(
  markdownIt.renderer.rules
)
markdownIt.renderer.rules.fence = (tokens, index, options, env, self) => {
  const token = tokens[index]
  const language = token.info.trim().split(/\s+/)[0] || "text"
  const rendered = defaultFenceRenderer
    ? defaultFenceRenderer(tokens, index, options, env, self)
    : self.renderToken(tokens, index, options)
  return codeBlockShell(rendered, language)
}

const MARKDOWN_BASE_CLASS = "whitespace-normal wrap-anywhere"

const THINK_MARKDOWN_CLASS =
  "space-y-4 [&_li>ol]:mt-1 [&_li>ol]:gap-1 [&_li>ul]:mt-1 [&_li>ul]:gap-1 [&_ol]:ml-2 [&_ol]:gap-2 [&_ul]:ml-2 [&_ul]:gap-2"

async function renderSettledMarkdown(content: string) {
  const { highlightSettledCode } = await import(
    "@/features/chat/runtime/chat-syntax-highlighter"
  )
  const tokens = markdownIt.parse(content, {})

  await Promise.all(
    tokens.map(async (token) => {
      if (token.type !== "fence") return
      const language = token.info.trim().split(/\s+/)[0] || "text"
      try {
        const highlighted = await highlightSettledCode(token.content, language)
        if (!highlighted) return
        token.type = "html_block"
        token.tag = ""
        token.nesting = 0
        token.content = codeBlockShell(highlighted, language)
      } catch {
        // Unknown languages remain escaped markdown-it code blocks.
      }
    })
  )

  return markdownIt.renderer.render(tokens, markdownIt.options, {})
}

const MarkdownFragment = React.memo(function MarkdownFragment({
  content,
  settled,
}: {
  content: string
  settled: boolean
}) {
  const { i18n: translation } = useTranslation()
  const language = translation.resolvedLanguage
  const plainHtml = React.useMemo(() => markdownIt.render(content, { language }), [content, language])
  const [highlightedHtml, setHighlightedHtml] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!settled || !content.includes("```")) {
      setHighlightedHtml(null)
      return
    }

    let cancelled = false
    void renderSettledMarkdown(content).then((html) => {
      if (!cancelled) setHighlightedHtml(html)
    })
    return () => {
      cancelled = true
    }
  }, [content, settled, language])

  return <div dangerouslySetInnerHTML={{ __html: highlightedHtml ?? plainHtml }} />
})

const MAX_INLINE_MARKDOWN_CHARS = 256 * 1024
const OVERSIZED_MARKDOWN_PREVIEW_CHARS = 16 * 1024

function ProjectedMarkdownContent({
  content,
  streaming = false,
  className,
}: {
  content: string
  streaming?: boolean
  className?: string
}) {
  const [projector] = React.useState(() => new IncrementalMarkdownProjector())
  const segments = React.useMemo(
    () => projector.project(content, !streaming),
    [content, projector, streaming]
  )
  const actions = React.useContext(DockActions)
  const openFile = useAnswerFileLink()
  const handleMarkdownClick = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target
      if (!(target instanceof Element)) return
      const file = target.closest<HTMLElement>("[data-answer-file]")
      if (file?.dataset.answerFile) {
        event.preventDefault()
        void openFile(file, file.dataset.answerFile)
        return
      }
      const preview = target.closest<HTMLElement>("[data-preview-exposure]")?.dataset.previewExposure
      if (actions && preview && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        event.preventDefault()
        actions.openResource({ kind: "preview", exposure: preview })
        return
      }
      const button = target.closest<HTMLButtonElement>("[data-copy-code]")
      if (!button) return
      const code = button.closest(".chat-code-block")?.querySelector("code")
      if (!code?.textContent) return
      void copyTextToClipboard(code.textContent)
    },
    [actions, openFile]
  )

  return (
    <div
      className={cn("chat-markdown", className)}
      data-streaming={streaming || undefined}
      onClick={handleMarkdownClick}
    >
      {segments.map((segment) => (
        <MarkdownFragment
          key={segment.id}
          content={segment.content}
          settled={!streaming && segment.stable}
        />
      ))}
    </div>
  )
}

const OversizedMarkdownContent = React.memo(function OversizedMarkdownContent({
  content,
  streaming,
  className,
}: {
  content: string
  streaming: boolean
  className?: string
}) {
  const [open, setOpen] = React.useState(false)
  const preview = React.useMemo(
    () =>
      streaming
        ? content.slice(-OVERSIZED_MARKDOWN_PREVIEW_CHARS)
        : content.slice(0, OVERSIZED_MARKDOWN_PREVIEW_CHARS),
    [content, streaming]
  )
  return (
    <details
      data-oversized-markdown
      className={cn("rounded-lg border border-border/55 bg-muted/15 px-3 py-2", className)}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer text-xs text-foreground/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {i18n.t("chat.agent.output")} · {formatArtifactSize(content.length * 2)}
      </summary>
      {open ? (
        <ProjectedMarkdownContent
          content={content}
          streaming={streaming}
          className="mt-2"
        />
      ) : (
        <pre className="mt-2 max-h-48 overflow-hidden whitespace-pre-wrap wrap-anywhere text-xs leading-5 text-foreground/55">
          {streaming ? "…\n" : null}
          {preview}
          {streaming ? null : "\n…"}
        </pre>
      )}
    </details>
  )
})

function MarkdownContent({
  content,
  streaming = false,
  className,
}: {
  content: string
  streaming?: boolean
  className?: string
}) {
  if (content.length > MAX_INLINE_MARKDOWN_CHARS) {
    return (
      <OversizedMarkdownContent
        content={content}
        streaming={streaming}
        className={className}
      />
    )
  }
  return (
    <ProjectedMarkdownContent
      content={content}
      streaming={streaming}
      className={className}
    />
  )
}

const AgentTextBlock = React.memo(function AgentTextBlock({
  content,
  streaming,
}: {
  content: string
  streaming: boolean
}) {
  return (
    // DSH AssistantMarkdown.module.css: 14/24 body; renderer/projector unchanged.
    <div className="text-sm leading-6 text-foreground">
      <MarkdownContent
        content={content}
        streaming={streaming}
        className={cn(MARKDOWN_BASE_CLASS, "text-sm leading-6")}
      />
    </div>
  )
})

type JsonObject = Record<string, unknown>

function objectValue(value: unknown): JsonObject | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : null
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value : ""
}

function numberValue(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

function terminalStatusTone(status: string) {
  const normalized = status.toLowerCase()
  if (normalized === "running") {
    return "border-sky-500/25 text-sky-700 dark:text-sky-400"
  }
  if (normalized === "exited" || normalized === "completed" || normalized === "succeeded") {
    return "border-emerald-500/25 text-emerald-700 dark:text-emerald-400"
  }
  if (normalized === "interrupted" || normalized === "cancelled" || normalized === "canceled") {
    return "border-amber-500/25 text-amber-700 dark:text-amber-400"
  }
  if (normalized === "failed" || normalized === "timed_out" || normalized === "error") {
    return "border-destructive/25 text-destructive"
  }
  return "border-border text-foreground/65"
}

function terminalStatusLabel(status: string) {
  switch (status.toLowerCase()) {
    case "running":
      return i18n.t("chat.agent.terminalRunning")
    case "exited":
    case "completed":
    case "succeeded":
      return i18n.t("chat.agent.terminalCompleted")
    case "interrupted":
    case "cancelled":
    case "canceled":
      return i18n.t("chat.agent.terminalInterrupted")
    case "timed_out":
      return i18n.t("chat.agent.terminalTimedOut")
    case "unknown":
      return i18n.t("chat.agent.toolResults.observationPending")
    case "failed":
    case "error":
      return i18n.t("chat.agent.failed")
    default:
      return status
  }
}

function TerminalMetaItem({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-medium tracking-wide text-foreground/45">{label}</p>
      <p className="mt-0.5 truncate font-mono text-[11px] leading-5 text-foreground/72">
        {value}
      </p>
    </div>
  )
}

function TerminalOutputBlock({ label, content }: { label: string; content: string }) {
  if (!content.trim()) {
    return null
  }

  return (
    <div className="space-y-1">
      <p className="text-[10px] font-medium tracking-wide text-foreground/45">{label}</p>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md border border-border/60 bg-muted/30 px-2.5 py-2 font-mono text-[11px] leading-5 text-foreground/75">
        {content}
      </pre>
    </div>
  )
}

function TerminalCommandResult({ view, failed }: { view: TerminalCommandView; failed: boolean }) {
  const { command, cwd, result } = view
  const status = stringValue(result?.status)
  const exitCode = numberValue(result?.exit_code)
  const exitLabel = exitCode === null ? "" : `${i18n.t("chat.agent.exitCode")} ${exitCode}`
  const state = status === "exited"
    ? exitLabel || i18n.t("chat.agent.toolResults.missingExitCode")
    : [terminalStatusLabel(status), exitLabel].filter(Boolean).join(" · ")
  const stdout = stringValue(result?.stdout) || stringValue(result?.output_tail)
    || stringValue(result?.output) || view.legacyOutput
  const stderr = stringValue(result?.stderr)
  const output = [stdout, stderr].filter(Boolean).join(stdout.endsWith("\n") ? "" : "\n")
  const message = view.error || stringValue(result?.failure_reason) || stringValue(result?.message)
  const hasNotice = Boolean(message) || result?.cursor_gap === true || result?.truncated === true
  const copyLabel = i18n.t("chat.agent.toolResults.copyOutput")
  const outputClass = "max-h-64 overflow-auto whitespace-pre-wrap wrap-anywhere px-3 py-2 font-mono text-xs leading-5"

  if (!command && !cwd && !state && !output && !hasNotice) return null

  return (
    <div data-terminal-command className="min-w-0 rounded-xl border border-border/70 bg-muted/25 text-muted-foreground">
      {(cwd || state || output) && (
        <div className="flex min-w-0 items-center gap-2 px-3 py-2 text-xs leading-5">
          <div className="flex min-w-0 grow flex-wrap gap-x-2">
            {cwd && <span className="min-w-0 truncate font-mono" title={cwd}>{cwd}</span>}
            {state && <span className={cn(failed && "text-destructive")}>{state}</span>}
          </div>
          {output && <Button type="button" variant="ghost" size="icon-xs" aria-label={copyLabel} title={copyLabel}
            onClick={() => { void copyTextToClipboard(output) }}>
            <CopyIcon aria-hidden="true" />
          </Button>}
        </div>
      )}
      {command && <pre className="max-h-28 overflow-auto whitespace-pre-wrap wrap-anywhere px-3 py-2 font-mono text-xs leading-5 text-foreground">
        <code>{command}</code>
      </pre>}
      {(stdout || stderr) && (
        <div className="border-t border-border/70">
          {stdout && <pre className={outputClass}>{stdout}</pre>}
          {stderr && <div>
            <p className="px-3 pt-2 text-xs">{i18n.t("chat.agent.stderr")}</p>
            <pre className={outputClass}>{stderr}</pre>
          </div>}
        </div>
      )}
      {hasNotice && (
        <div className="space-y-1 border-t border-border/70 px-3 py-2 text-xs">
          {message && <p className={cn("max-h-24 overflow-auto whitespace-pre-wrap wrap-anywhere", failed && "text-destructive")}>{message}</p>}
          {result?.cursor_gap === true && <p>{i18n.t("chat.agent.toolResults.outputGap")}</p>}
          {result?.truncated === true && <p>{i18n.t("chat.agent.toolResults.truncated")}</p>}
        </div>
      )}
    </div>
  )
}

function TerminalListResult({ result }: { result: JsonObject }) {
  const sessions = Array.isArray(result.sessions)
    ? result.sessions.map(objectValue).filter((session): session is JsonObject => Boolean(session))
    : []

  if (!sessions.length) {
    return (
      <div className="rounded-md border border-border/60 bg-muted/20 px-2.5 py-2 text-[11px] text-foreground/60">
        {i18n.t("chat.agent.noSessions")}
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {sessions.map((session, index) => {
        const sessionId = stringValue(session.session_id) || `session-${index + 1}`
        const status = stringValue(session.status)
        return (
          <div
            key={`${sessionId}-${index}`}
            className="space-y-1.5 rounded-md border border-border/60 bg-muted/20 p-2.5"
          >
            <div className="flex min-w-0 items-center gap-2">
              <TerminalIcon className="size-3.5 flex-none text-foreground/55" />
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground/75">
                {stringValue(session.command) || sessionId}
              </span>
              {status ? (
                <Badge
                  variant="outline"
                  className={cn(
                    "h-5 rounded-full bg-transparent px-1.5 text-[10px]",
                    terminalStatusTone(status)
                  )}
                >
                  {terminalStatusLabel(status)}
                </Badge>
              ) : null}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <TerminalMetaItem label={i18n.t("chat.agent.session")} value={sessionId} />
              <TerminalMetaItem label={i18n.t("chat.agent.cwd")} value={stringValue(session.cwd) || "-"} />
            </div>
            <TerminalOutputBlock
              label={i18n.t("chat.agent.recentOutput")}
              content={stringValue(session.last_output_tail)}
            />
          </div>
        )
      })}
    </div>
  )
}

type SandboxPreviewResult = {
  exposureId: string
  previewUrl: string
  label: string
  port: number | null
  status: string
  expiresAt: string
}

function sandboxPreviewResult(tool: ToolCallView): SandboxPreviewResult | null {
  if (tool.name !== "expose_sandbox_port") {
    return null
  }

  const parsed = parseLeadingJsonObject(tool.output)
  if (!parsed) {
    return null
  }

  const result = objectValue(parsed.result) ?? parsed
  const exposureId = stringValue(result.exposure_id)
  const previewUrl = stringValue(result.preview_url)
  if (!exposureId || !previewUrl) {
    return null
  }

  return {
    exposureId,
    previewUrl,
    label: stringValue(result.label),
    port: numberValue(result.port),
    status: stringValue(result.status) || "active",
    expiresAt: stringValue(result.expires_at),
  }
}

function sandboxPreviewStatusLabel(status: string) {
  const key = status.toLowerCase()
  if (
    key === "active" ||
    key === "expired" ||
    key === "stopped" ||
    key === "tunnel_disconnected" ||
    key === "provider_unavailable"
  ) {
    return i18n.t(`sandboxPreview.card.status.${key}`)
  }

  return status
}

function sandboxPreviewStatusTone(status: string) {
  switch (status.toLowerCase()) {
    case "active":
      return "border-emerald-500/25 text-emerald-700 dark:text-emerald-400"
    case "expired":
    case "stopped":
      return "border-amber-500/25 text-amber-700 dark:text-amber-400"
    case "tunnel_disconnected":
    case "provider_unavailable":
      return "border-destructive/25 text-destructive"
    default:
      return "border-border text-foreground/65"
  }
}

function formatSandboxPreviewExpiry(value: string) {
  const date = new Date(value)
  if (!value || Number.isNaN(date.getTime())) {
    return ""
  }

  return new Intl.DateTimeFormat(getCurrentLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date)
}

function SandboxPreviewResultCard({ result, inspect }: { result: SandboxPreviewResult; inspect?: React.ReactNode }) {
  const actions = React.useContext(DockActions)
  const expiresAt = formatSandboxPreviewExpiry(result.expiresAt)
  const isActive = result.status.toLowerCase() === "active"

  return (
    <div className="chat-tool-shell rounded-xl border border-border/70 bg-muted/20 p-3.5 text-foreground">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-foreground/5 text-sky-700 dark:text-sky-400">
          <Globe2Icon className="size-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium">
              {result.label || i18n.t("sandboxPreview.card.title")}
            </p>
            <Badge
              variant="outline"
              className={cn(
                "h-5 rounded-full bg-transparent px-1.5 text-[10px]",
                sandboxPreviewStatusTone(result.status)
              )}
            >
              {sandboxPreviewStatusLabel(result.status)}
            </Badge>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-foreground/58">
            {result.port ? (
              <span>{i18n.t("sandboxPreview.card.port", { port: result.port })}</span>
            ) : null}
            {expiresAt ? (
              <span>{i18n.t("sandboxPreview.card.expiresAt", { time: expiresAt })}</span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-2">
        {isActive ? (
          <Button asChild size="sm">
            <a
              onClick={event => {
                if (actions && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                  event.preventDefault()
                  actions.openResource({ kind: "preview", exposure: result.exposureId })
                }
              }}
              href={sandboxPreviewLaunchPath(result.exposureId)}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLinkIcon />
              {i18n.t("sandboxPreview.card.open")}
            </a>
          </Button>
        ) : (
          <p className="text-xs text-foreground/58">
            {i18n.t("sandboxPreview.card.unavailable")}
          </p>
        )}
      </div>
      {inspect}
    </div>
  )
}

function reasoningPreview(content: string, streaming: boolean) {
  const firstLine = (paragraph: string) => paragraph.slice(0, 240).split("\n", 1)[0].trim().replaceAll("**", "")
  if (!streaming) return firstLine(content)
  const paragraphs = content.slice(-4096).split(/\r?\n(?:[\t ]*\r?\n)+/)
  const firstCompleteStart = content.length > 4096 ? 1 : 0
  for (let index = paragraphs.length - 1; index >= firstCompleteStart; index--) {
    const paragraph = paragraphs[index]
    if (index === paragraphs.length - 1 && !paragraph.includes("\n")) continue
    const line = firstLine(paragraph)
    if (line) return line
  }
  return content.slice(0, 4096).includes("\n") ? firstLine(content) : ""
}

const ThinkBlockView = React.memo(function ThinkBlockView({
  block,
  streaming,
}: {
  block: ThinkBlock
  streaming: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const preview = React.useMemo(
    () => reasoningPreview(block.content, streaming),
    [block.content, streaming]
  )

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col">
      <CollapsibleTrigger asChild>
        <button type="button" className="chat-process-disclosure" data-chat-reasoning-row>
          <ChatProcessRowIcon><BrainCircuitIcon /></ChatProcessRowIcon>
          <span className="chat-reasoning-label">{t("workbench.reasoning")}</span>
          {!open && preview ? (
            <span className="chat-process-meta">
              {" "}
              <span data-chat-reasoning-preview className="chat-process-ellipsis">{preview}</span>
            </span>
          ) : null}
        </button>
      </CollapsibleTrigger>

      <CollapsibleContent className="animated-collapsible-content chat-process-detail [&_code]:text-xs">
        <MarkdownContent
          content={block.content}
          streaming={streaming}
          className={cn(MARKDOWN_BASE_CLASS, THINK_MARKDOWN_CLASS)}
        />
      </CollapsibleContent>
    </Collapsible>
  )
})

export const ToolCallCard = React.memo(function ToolCallCard({
  tool,
  nodeId,
  activityEnded,
  canRespondToUserInput,
  onSubmitUserInput,
}: {
  tool: ToolCallView
  nodeId?: string
  activityEnded?: boolean
  canRespondToUserInput: boolean
  onSubmitUserInput?: (response: AgentUserInputResponse) => Promise<void>
}) {
  const { t } = useTranslation()
  const dock = React.useContext(DockActions)
  if (tool.name === "update_plan") {
    return null
  }

  const inspect = nodeId ? <InspectToolCall id={nodeId} /> : null
  const specialized = renderSpecializedTool({
    tool,
    inspect,
    canRespondToUserInput,
    onSubmitUserInput,
  })
  if (specialized) {
    return specialized
  }

  const previewResult = sandboxPreviewResult(tool)
  const presentation = getToolCallPresentation(tool)
  const fileReference = presentation.workspaceFile
  const publishedFile = presentation.publishedFile
  const openFileLabel = fileReference && t(fileReference.pinned ? "chat.agent.openReferencedVersion" : "chat.agent.openCurrentVersion")
  if (previewResult) {
    return <SandboxPreviewResultCard result={previewResult} inspect={inspect} />
  }
  const rawDetails = [
    ...(tool.input.trim() ? [{ label: t("chat.agent.input"), content: tool.input }] : []),
    ...(tool.output.trim() ? [{ label: t("chat.agent.output"), content: tool.output }] : []),
  ]

  return (
    <ToolCallShell
      tool={tool}
      activityEnded={activityEnded}
      inspect={inspect}
      title={presentation.action ? <ToolActionLabel action={presentation.action} /> : presentation.title}
      icon={presentation.action ? <ToolActionIcon kind={presentation.action.kind} /> : undefined}
      summary={presentation.summary}
      summaryTone={presentation.summaryTone}
      statusLabel={presentation.statusLabel}
      successLabel={presentation.successLabel}
      resourceAction={dock && fileReference ? <OpenResource
        target={documentTarget(fileReference)}
        aria-label={openFileLabel ?? undefined}
        title={openFileLabel ?? undefined}
        className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-1 focus-visible:outline-ring"
      >
        <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
      </OpenResource> : undefined}
      autoOpenActive={false}
      className={presentation.terminalCommand ? "chat-tool-shell-command" : undefined}
    >
      {presentation.terminalCommand ? <TerminalCommandResult
        view={presentation.terminalCommand} failed={presentation.summaryTone === "error"}
      /> : presentation.webResult ? <>
        <ToolDetailSections details={presentation.details} />
        <WebToolResultDetails result={presentation.webResult} />
      </> : presentation.discoveryPreview ? (
        <>
          <ToolDetailSections details={[presentation.discoveryPreview]} />
          <RawToolDetails details={rawDetails} />
        </>
      ) : presentation.skillCatalog ? (
        <ToolSkillCatalog skills={presentation.skillCatalog} rawDetails={rawDetails} nodeId={nodeId} />
      ) : presentation.terminalList ? (
        <>
          <TerminalListResult result={presentation.terminalList} />
          <RawToolDetails details={rawDetails} />
        </>
      ) : <ToolDetailSections details={presentation.details.length ? presentation.details : rawDetails} />}
      {publishedFile && <OpenResource className="text-xs underline" target={documentTarget(publishedFile)}>
        {i18n.t(publishedFile.pinned ? "chat.agent.openReferencedVersion" : "chat.agent.openCurrentVersion")}
      </OpenResource>}
    </ToolCallShell>
  )
})

const TextNodeRenderer: WebNodeRenderer<TextWebNodePayload> = ({ node, context }) => (
  <div>
    {node.payload.content ? <AgentTextBlock content={node.payload.content} streaming={node.payload.streaming} /> : null}
    <ImageGallery images={node.payload.images ?? []} accessToken={context.accessToken} onReference={context.onImageReference} />
  </div>
)

const ReasoningNodeRenderer: WebNodeRenderer<ReasoningWebNodePayload> = ({
  node,
}) => (
  <ThinkBlockView
    block={node.payload.block}
    streaming={node.payload.streaming}
  />
)

const UpdateNodeRenderer: WebNodeRenderer<UpdateWebNodePayload> = ({ node }) => (
  <p className="text-sm leading-7 text-foreground/72">{node.payload.content}</p>
)

const ToolNodeRenderer: WebNodeRenderer<ToolWebNodePayload | null> = ({
  node,
  context,
}) =>
  node.payload ? (
    <div className="space-y-2">
    <ToolCallCard
      tool={node.payload.tool}
      nodeId={node.nodeId}
      activityEnded={context.toolActivityEnded}
      canRespondToUserInput={node.payload.canRespondToUserInput && Boolean(context.activeHumanNeedId) &&
        (node.payload.tool.needId ?? node.payload.tool.protocolId) === context.activeHumanNeedId}
      onSubmitUserInput={context.onSubmitUserInput}
    />
    {node.payload.tool.settlementStatus === "outcome_unknown" ? <p className="break-words text-xs text-amber-700 dark:text-amber-400">
      {i18n.t("images.unknownOperation")}{node.payload.tool.operation?.executionIdentity ? <code className="ml-1 select-all">{node.payload.tool.operation.executionIdentity}</code> : null}
    </p> : null}
    {node.payload.tool.operation?.status === "save_pending" ? <p className="break-words text-xs text-amber-700 dark:text-amber-400">{i18n.t("images.savePending")}<code className="ml-1 select-all">{node.payload.tool.operation.executionIdentity}</code></p> : null}
    {node.payload.tool.operation?.model ? <p className="text-xs text-muted-foreground" title={node.payload.tool.operation.model.profileId}>{i18n.t("images.actualModel")}: {node.payload.tool.operation.model.displayName || node.payload.tool.operation.model.profileId}</p> : null}
    <ImageGallery images={node.payload.tool.images ?? []} accessToken={context.accessToken} onReference={context.onImageReference} />
    </div>
  ) : null

const FallbackNodeRenderer: WebNodeRenderer = ({ node }) => (
  <div className="rounded-lg border border-border/70 bg-muted/25 px-3 py-2 text-xs text-foreground/65">
    <p className="font-medium text-foreground/80">
      {node.fallback.localizationKey
        ? i18n.t(`chat.agent.${node.fallback.localizationKey}`)
        : node.fallback.title}
    </p>
    {node.fallback.summary ? (
      <p className="mt-1 whitespace-pre-wrap wrap-anywhere leading-5">
        {node.fallback.summary}
      </p>
    ) : null}
  </div>
)

const FrontendNoticeRenderer: WebNodeRenderer<FrontendNoticePayload> = ({
  node,
}) => (
  <aside className="rounded-xl border border-sky-500/20 bg-sky-500/5 px-3 py-2.5">
    <p className="text-xs font-medium text-foreground/85">{node.payload.title}</p>
    {node.payload.body ? (
      <p className="mt-1 text-xs leading-5 text-foreground/60">{node.payload.body}</p>
    ) : null}
  </aside>
)

const DEFAULT_WEB_NODE_REGISTRY = new WebNodeRendererRegistry()
registerDefaultWebNodeRenderer(DEFAULT_WEB_NODE_REGISTRY, "text", TextNodeRenderer)
registerDefaultWebNodeRenderer(
  DEFAULT_WEB_NODE_REGISTRY,
  "reasoning",
  ReasoningNodeRenderer
)
registerDefaultWebNodeRenderer(DEFAULT_WEB_NODE_REGISTRY, "update", UpdateNodeRenderer)
registerDefaultWebNodeRenderer<AgentReport>(DEFAULT_WEB_NODE_REGISTRY, "agent-report",
  ({ node }) => <AgentReportStep report={node.payload} />)
registerDefaultWebNodeRenderer(DEFAULT_WEB_NODE_REGISTRY, "tool", ToolNodeRenderer)
registerDefaultWebNodeRenderer(
  DEFAULT_WEB_NODE_REGISTRY,
  "subagent",
  SubagentNodeRenderer
)
DEFAULT_WEB_NODE_REGISTRY.register<FrontendNoticePayload>(
  FRONTEND_WEB_PLUGIN_ID,
  "notice",
  FrontendNoticeRenderer,
  (payload): payload is FrontendNoticePayload => {
    const value = objectValue(payload)
    return Boolean(
      value &&
        typeof value.title === "string" &&
        value.title.trim() &&
        value.title.length <= 160 &&
        (value.body === undefined ||
          (typeof value.body === "string" && value.body.length <= 2000))
    )
  }
)
DEFAULT_WEB_NODE_REGISTRY.register<WorkspaceArtifactsWebNodePayload>(
  WORKSPACE_WEB_PLUGIN_ID,
  "artifact-stack",
  WorkspaceArtifactsRenderer,
  (payload): payload is WorkspaceArtifactsWebNodePayload => {
    const value = objectValue(payload)
    return Boolean(
      value &&
        Array.isArray(value.artifacts) &&
        (value.changes == null || (Array.isArray(value.changes) && value.changes.every(item => {
          const change = objectValue(item)
          return typeof change?.path === "string" && typeof change.workspaceId === "string" &&
            typeof change.objectId === "string" && ["create_folder", "rename_move", "delete"].includes(String(change.action))
        }))) &&
        value.artifacts.every((item) => {
          const artifact = objectValue(item)
          return Boolean(
            artifact &&
              typeof artifact.artifactId === "string" &&
              typeof artifact.workspaceId === "string" &&
              typeof artifact.objectId === "string" &&
              typeof artifact.path === "string" &&
              typeof artifact.mimeType === "string" &&
              typeof artifact.source === "string" &&
              (artifact.versionId === null ||
                typeof artifact.versionId === "string") &&
              (artifact.sizeBytes === null ||
                typeof artifact.sizeBytes === "number")
          )
        })
    )
  }
)

const webNodeKey = (node: ReturnType<WebNodeProjectionCache["project"]>[number]) => node.nodeId
const estimateWebNode = () => 120

const WebNodeItem = React.memo(function WebNodeItem({
  node,
  context,
}: {
  node: ReturnType<WebNodeProjectionCache["project"]>[number]
  context: {
    prefersReducedMotion: boolean
    onSubmitUserInput?: (response: AgentUserInputResponse) => Promise<void>
    showWorkspaceArtifacts?: boolean
  }
}) {
  return (
    <div data-chat-row-key={node.nodeId} data-web-node-row>
      <WebNodeSeat
        node={node}
        registry={DEFAULT_WEB_NODE_REGISTRY}
        context={context}
        fallbackRenderer={FallbackNodeRenderer}
      />
    </div>
  )
})

function AnswerFileScope({ source, names, children }: {
  source: AssistantEntry | null
  names?: Record<string, string>
  children: React.ReactNode
}) {
  const id = source?.id
  const environment = source?.sandboxEnvironmentId
  const label = environment ? names?.[environment] : undefined
  const value = React.useMemo(() => id ? { id, sandboxEnvironmentId: environment, label } : null,
    [id, environment, label])
  return <AnswerFileSource.Provider value={value}>{children}</AnswerFileSource.Provider>
}

export const WebNodeList = React.memo(function WebNodeList({
  accessToken, onImageReference, sandboxDisplayNames,
  pane,
  isStreaming = false,
  prefersReducedMotion = false,
  canRespondToUserInput = false,
  activeHumanNeedId,
  onSubmitUserInput,
  subagentOrder = [],
  subagents = {},
  showWorkspaceArtifacts,
  process,
}: {
  accessToken?: string | null
  onImageReference?: (image: ImageReference) => void
  pane: AgentPaneState
  sandboxDisplayNames?: Record<string, string>
  isStreaming?: boolean
  prefersReducedMotion?: boolean
  canRespondToUserInput?: boolean
  activeHumanNeedId?: string | null
  onSubmitUserInput?: (response: AgentUserInputResponse) => Promise<void>
  subagentOrder?: string[]
  subagents?: Record<string, SubagentView>
  showWorkspaceArtifacts?: boolean
  process?: {
    entry: AssistantEntry
    forceOpen: boolean
    duration: string | null
    lastInRun: boolean
    hasApprovalCard: boolean
    modelAttempts?: ModelAttemptsByStep
    retries?: readonly (readonly ConversationModelAttempt[])[]
    contextRecords?: readonly ContextRecord[]
  }
}) {
  const [projectionCache] = React.useState(() => new WebNodeProjectionCache())
  const artifactsVisible = process ? showWorkspaceArtifactsForEntry(process.entry) : (showWorkspaceArtifacts ?? !isStreaming)
  const nodes = React.useMemo(
    () =>
      projectionCache.project(
        pane,
        { streaming: isStreaming, canRespondToUserInput, showWorkspaceArtifacts: artifactsVisible },
        { order: subagentOrder, records: subagents },
        process?.entry.reportTurn
      ),
    [canRespondToUserInput, isStreaming, pane, projectionCache, subagentOrder, subagents, process?.entry.reportTurn, artifactsVisible]
  )
  const toolActivityEnded = process?.entry.status === "error" ||
    ["completed", "failed", "cancelled", "suspended"].includes(process?.entry.runStatus ?? "")
  const context = React.useMemo(
    () => ({ prefersReducedMotion, onSubmitUserInput, activeHumanNeedId, accessToken, onImageReference, toolActivityEnded, showWorkspaceArtifacts: artifactsVisible }),
    [onSubmitUserInput, prefersReducedMotion, activeHumanNeedId, accessToken, onImageReference, toolActivityEnded, artifactsVisible]
  )
  const pinnedKeys = React.useMemo(() => activeHumanNeedId ? nodes.filter((node) => {
    // Declared plugin envelopes pass the common gate without promising the
    // renderer's private payload shape. Keep malformed nodes in its fallback.
    const payload = node.payload
    if (node.pluginId !== DEFAULT_WEB_PLUGIN_ID || node.renderer !== "tool" ||
      !payload || typeof payload !== "object" || !("tool" in payload)) return false
    const tool = payload.tool
    if (!tool || typeof tool !== "object") return false
    const needId = "needId" in tool ? tool.needId : undefined
    const protocolId = "protocolId" in tool ? tool.protocolId : undefined
    return (needId ?? protocolId) === activeHumanNeedId
  }).map(webNodeKey) : [], [activeHumanNeedId, nodes])
  const eligible = React.useCallback((node: (typeof nodes)[number]) =>
    !projectionCache.isDeclaredNode(pane, node) && DEFAULT_WEB_NODE_REGISTRY.resolve(node) !== null, [pane, projectionCache])
  const projectHistory = React.useCallback((entry: AssistantEntry) =>
    projectionCache.project(entry.pane, { streaming: false, canRespondToUserInput: false, showWorkspaceArtifacts: artifactsVisible },
      { order: entry.subagentOrder, records: entry.subagents }, entry.reportTurn), [projectionCache, artifactsVisible])
  if (process) return <ChatProcessNodes projectHistory={projectHistory} entry={process.entry} nodes={nodes} contextRecords={process.contextRecords} accessToken={accessToken} eligible={eligible}
    forceOpen={process.forceOpen} duration={process.duration} lastInRun={process.lastInRun} hasApprovalCard={process.hasApprovalCard} retries={process.retries} modelAttempts={process.modelAttempts}
    pinnedKeys={pinnedKeys} activeNeedId={activeHumanNeedId}>
    {node => <AnswerFileScope source={projectionCache.answerSource(pane, node, process.entry)} names={sandboxDisplayNames}>
      <WebNodeItem node={node} context={context} />
    </AnswerFileScope>}
  </ChatProcessNodes>
  return <div className="text-sm"><ChatRowWindow nested items={nodes} getKey={webNodeKey} estimateSize={estimateWebNode} gap={12} pinnedKeys={pinnedKeys}>
    {node => <WebNodeItem node={node} context={context} />}
  </ChatRowWindow></div>
})
