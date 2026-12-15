import * as React from "react"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import type {
  ToolCallStatus,
  ToolCallView,
} from "@/features/chat/chat-pane-state"
import { i18n } from "@/lib/i18n/i18n"
import { cn } from "@/lib/utils"
import { CircleHelpIcon, CircleMinusIcon, CircleXIcon, DotIcon, LoaderCircleIcon, WrenchIcon } from "lucide-react"
import { ChatProcessRowIcon } from "./chat-process-row-icon"
import { PackageReceiptAction } from "@/features/plugins/package-receipt"

function toolStatusLabel(status: ToolCallStatus) {
  switch (status) {
    case "preparing":
      return i18n.t("chat.agent.preparingArguments")
    case "pending":
      return i18n.t("chat.agent.waitingToDispatch")
    case "running":
      return i18n.t("chat.agent.dispatched")
    case "waiting":
      return i18n.t("chat.agent.awaitingInput")
    case "succeeded":
      return i18n.t("chat.agent.success")
    case "failed":
      return i18n.t("chat.agent.failed")
    case "cancelled":
      return i18n.t("chat.agent.cancelled")
    default:
      return status
  }
}

function statusTone(status: ToolCallStatus) {
  switch (status) {
    case "running":
      return "text-sky-700 dark:text-sky-400"
    case "waiting":
      return "text-amber-700 dark:text-amber-400"
    case "succeeded":
      return "text-muted-foreground"
    case "failed":
      return "text-destructive"
    case "cancelled":
      return "text-amber-700 dark:text-amber-400"
    default:
      return "text-foreground/65"
  }
}

export function ToolCallShell({
  tool,
  activityEnded = false,
  title,
  summary,
  summaryTone,
  statusLabel,
  successLabel,
  icon,
  children,
  inspect,
  resourceAction,
  defaultOpen,
  autoOpenActive = false,
  autoOpenWaiting = false,
  lockOpen = false,
  className,
}: {
  tool: ToolCallView
  activityEnded?: boolean
  title?: React.ReactNode
  summary?: React.ReactNode
  summaryTone?: "error"
  statusLabel?: React.ReactNode
  successLabel?: string
  icon?: React.ReactNode
  children: React.ReactNode
  inspect?: React.ReactNode
  resourceAction?: React.ReactNode
  defaultOpen?: boolean
  autoOpenActive?: boolean
  autoOpenWaiting?: boolean
  lockOpen?: boolean
  className?: string
}) {
  const isActive = tool.status === "running" || tool.status === "waiting"
  const preparing = tool.status === "preparing"
  const executing = tool.status === "running" && !activityEnded
  const unconfirmed = activityEnded && (tool.status === "pending" || tool.status === "running")
  const isTerminal =
    tool.status === "succeeded" ||
    tool.status === "failed" ||
    tool.status === "cancelled"
  const [open, setOpen] = React.useState(
    defaultOpen ?? (autoOpenActive && isActive)
  )
  const previousStatusRef = React.useRef<ToolCallStatus>(tool.status)
  const notStarted = tool.settlementStatus === "not_started"
  const showError = !notStarted && (tool.status === "failed" || summaryTone === "error")
  const outcomeUnknown = unconfirmed || tool.settlementStatus === "outcome_unknown"
  const savePending = tool.operation?.status === "save_pending"
  const attention = outcomeUnknown || savePending
  const quietSuccess = tool.status === "succeeded" && statusLabel == null && !summaryTone && !attention
  const progressLabel = activityEnded && preparing ? i18n.t("chat.agent.incompleteArguments")
    : tool.status === "succeeded" && successLabel ? successLabel : toolStatusLabel(tool.status)
  const distinctFailure = tool.settlementStatus === "denied" || tool.settlementStatus === "timed_out"
  const settlementLabel = outcomeUnknown ? i18n.t("trajectory.statuses.outcome_unknown")
    : savePending ? i18n.t("chat.agent.storagePending")
    : distinctFailure ? i18n.t(`trajectory.statuses.${tool.settlementStatus}`) : progressLabel
  const visibleStatus = notStarted ? i18n.t("trajectory.statuses.not_started") : statusLabel ?? settlementLabel
  const describedFailure = showError && !distinctFailure && Boolean(summary) && tool.output.trim().length > 0 && statusLabel == null && !attention
  const showStatus = !quietSuccess && !describedFailure
  const StatusIcon = showError ? CircleXIcon
    : notStarted || tool.status === "cancelled" ? CircleMinusIcon
    : executing ? LoaderCircleIcon
    : tool.status === "waiting" || attention ? CircleHelpIcon : DotIcon

  React.useEffect(() => {
    const previousStatus = previousStatusRef.current
    if (
      (autoOpenActive && isActive) ||
      (autoOpenWaiting && tool.status === "waiting")
    ) {
      setOpen(true)
    } else if (
      ((autoOpenActive && previousStatus === "running") ||
        ((autoOpenActive || autoOpenWaiting) && previousStatus === "waiting")) &&
      isTerminal
    ) {
      setOpen(false)
    }
    previousStatusRef.current = tool.status
  }, [autoOpenActive, autoOpenWaiting, isActive, isTerminal, tool.status])

  return (
    <Collapsible
      open={open}
      disabled={preparing}
      onOpenChange={(nextOpen) => {
        if (lockOpen && !nextOpen) return
        setOpen(nextOpen)
      }}
      className={cn(
        "chat-tool-shell @container/tool",
        resourceAction ? "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-1" : "flex flex-col",
        className
      )}
    >
      <CollapsibleTrigger asChild>
        <button
          type="button"
          data-tool-call-id={tool.id}
          data-tool-status={tool.status}
          className="chat-process-disclosure chat-tool-row"
        >
          <ChatProcessRowIcon>{icon ?? <WrenchIcon />}</ChatProcessRowIcon>
          <span data-tool-title className="chat-tool-row-title chat-process-ellipsis">{title ?? tool.name}</span>
          {summary ? (
            <span className={cn("chat-process-meta chat-tool-row-summary", showError && "chat-process-error")}>
              {" "}
              <span data-tool-summary className="chat-process-ellipsis">{summary}</span>
            </span>
          ) : null}
          <span
            aria-live="polite"
            className={showStatus ? cn(
              "chat-tool-row-status",
              notStarted ? "text-muted-foreground" : summaryTone === "error" ? "text-destructive" : attention ? "text-amber-700 dark:text-amber-400"
                : tool.status === "succeeded" && statusLabel != null ? "text-foreground/60" : statusTone(tool.status)
            ) : undefined}
          >
            {showStatus && <StatusIcon
              aria-hidden="true"
              className={cn(
                "size-3 shrink-0",
                executing && "motion-safe:animate-spin"
              )}
            />}
            <span data-tool-status-label className={showStatus ? undefined : "sr-only"}>{visibleStatus}</span>
          </span>
        </button>
      </CollapsibleTrigger>
      {resourceAction}
      <CollapsibleContent className={cn("animated-collapsible-content chat-process-detail", resourceAction && "col-span-full")}>
        {children}
        {open && tool.status === "succeeded" && tool.operation?.status === "completed" && tool.operation.executionIdentity &&
          <PackageReceiptAction identity={tool.operation.executionIdentity} />}
        {open && inspect}
      </CollapsibleContent>
    </Collapsible>
  )
}
