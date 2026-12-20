import * as React from "react"
import { BrainCircuitIcon, ChevronDownIcon, ListTreeIcon } from "lucide-react"
import type { TFunction } from "i18next"
import { useTranslation } from "react-i18next"
import { IconContextInjectionOutlineRegular } from "@/app/dsh/document-primitives.js"
import { getCurrentLocale } from "@/lib/i18n/i18n"
import { cn } from "@/lib/utils"
import type { AssistantProcessGroup } from "../model/assistant-process"
import { projectAgentReportTurns } from "../model/agent-report-turns"
import type { ChatEntry } from "../gateway-chat-types"
import { ChatProcessRowIcon } from "./chat-process-row-icon"
import { ToolActionIcon } from "./tool-action-label"

// A bounded UI preference store per mounted panel. No message bodies or business state.
type DisclosureChoices = Map<string, boolean>
const DisclosureContext = React.createContext<DisclosureChoices | null>(null)

function rememberChoice(choices: DisclosureChoices, identity: string, expanded: boolean) {
  choices.delete(identity)
  choices.set(identity, expanded)
  if (choices.size > 512) choices.delete(choices.keys().next().value!)
}

export function ChatProcessDisclosureProvider({ children }: { children: React.ReactNode }) {
  const [choices] = React.useState<DisclosureChoices>(() => new Map())
  return <DisclosureContext.Provider value={choices}>{children}</DisclosureContext.Provider>
}

export function useAgentReportTurns(entries: ChatEntry[], viewport: React.RefObject<HTMLDivElement | null>) {
  const [interacting, setInteracting] = React.useState<ReadonlyMap<string, string>>(() => new Map())
  React.useEffect(() => {
    let mounted = true
    const update = () => {
      if (!mounted) return
      const rows = new Map<string, string>()
      const remember = (node: Node | null) => {
        if (!node || !viewport.current?.contains(node)) return
        const element = node instanceof Element ? node : node.parentElement
        const row = element?.closest<HTMLElement>("[data-chat-entry-role][data-chat-row-key]")?.dataset
        if (row?.chatRowKey && (row.chatEntryRole === "assistant" || row.chatEntryRole === "agent-report" || row.chatEntryRole === "context")) {
          rows.set(row.chatRowKey, row.chatEntryRole)
        }
      }
      remember(document.activeElement)
      const selection = window.getSelection()
      if (selection && !selection.isCollapsed) {
        remember(selection.anchorNode)
        remember(selection.focusNode)
      }
      setInteracting(previous => previous.size === rows.size && [...rows].every(([key, role]) => previous.get(key) === role) ? previous : rows)
    }
    const afterBlur = () => queueMicrotask(update)
    document.addEventListener("focusin", update)
    document.addEventListener("focusout", afterBlur)
    document.addEventListener("selectionchange", update)
    update()
    return () => {
      mounted = false
      document.removeEventListener("focusin", update)
      document.removeEventListener("focusout", afterBlur)
      document.removeEventListener("selectionchange", update)
    }
  }, [viewport])
  return React.useMemo(() => ({
    turns: projectAgentReportTurns(entries, interacting),
    interactingRows: interacting,
  }), [entries, interacting])
}

function hasProcessInteraction(root: HTMLElement | null) {
  const selection = window.getSelection()
  return Boolean(root && (root.contains(document.activeElement) ||
    (selection && !selection.isCollapsed && selection.containsNode(root, true))))
}

/** Wait before restructuring the window, not just before hiding its rows.
 * Inserting historical tool rows ahead of a selection can otherwise unmount it. */
export function useProcessConsolidation(complete: boolean, rootRef: React.RefObject<HTMLDivElement | null>) {
  const [accepted, setAccepted] = React.useState(complete)
  React.useLayoutEffect(() => {
    if (typeof document === "undefined") return
    const root = rootRef.current
    let disposed = false
    const apply = () => {
      if (!disposed) setAccepted(current => complete && (current || !hasProcessInteraction(root)))
    }
    const interactionEnded = () => queueMicrotask(apply)
    root?.addEventListener("focusout", interactionEnded)
    document.addEventListener("selectionchange", interactionEnded)
    apply()
    return () => {
      disposed = true
      root?.removeEventListener("focusout", interactionEnded)
      document.removeEventListener("selectionchange", interactionEnded)
    }
  }, [complete, rootRef])
  return complete && accepted
}

export function useChatProcessDisclosures(forceOpen: boolean) {
  const sharedChoices = React.useContext(DisclosureContext)
  const [localChoices] = React.useState<DisclosureChoices>(() => new Map())
  const choices = sharedChoices ?? localChoices
  const [, rerender] = React.useReducer(value => value + 1, 0)

  const isExpanded = (group: AssistantProcessGroup) => forceOpen || choices.get(group.id) === true
  const toggle = (group: AssistantProcessGroup, button: HTMLButtonElement, nested: readonly AssistantProcessGroup[] = []) => {
    if (forceOpen) return
    const expanded = !isExpanded(group)
    if (!expanded) {
      button.focus({ preventScroll: true })
      for (const child of nested) choices.delete(child.id)
    }
    rememberChoice(choices, group.id, expanded)
    rerender()
  }
  const reveal = (group: AssistantProcessGroup) => {
    if (isExpanded(group)) return
    rememberChoice(choices, group.id, true)
    rerender()
  }
  return { isExpanded, toggle, reveal }
}

export function ChatTurnSummary({ duration }: { duration: string | null }) {
  const { t } = useTranslation()
  return <div className="chat-turn-summary" data-chat-turn-summary>
    <span className="chat-process-ellipsis">{duration ? t("presentation.processDuration", { duration }) : t("presentation.processCompleted")}</span>
  </div>
}

function processGroupTitle(t: TFunction, activities?: AssistantProcessGroup["activities"]) {
  if (!activities?.length) return t("presentation.process")
  if (activities.length === 1 && activities[0] === "tool") return t("presentation.processTools")
  const [first, ...rest] = activities.slice(0, 3).map(activity => t(`presentation.processActivities.${activity}`))
  const heading = first.charAt(0).toLocaleUpperCase(getCurrentLocale()) + first.slice(1)
  if (rest.length === 0) return heading
  if (rest.length === 1) return t("presentation.processActivityPair", { first: heading, second: rest[0] })
  const title = [heading, ...rest].join(t("presentation.processActivitySeparator"))
  return activities.length > 3 ? t("presentation.processActivityMore", { title }) : title
}

export function ChatProcessButton({ expanded, disabled, summary, duration, activities, controls, onToggle }: {
  expanded: boolean
  disabled: boolean
  summary?: "failed" | "completed" | "beforeApproval" | "cancelled" | "cancelledWithFailures"
  duration?: string | null
  activities?: AssistantProcessGroup["activities"]
  controls?: string
  onToggle: (event: React.MouseEvent<HTMLButtonElement>) => void
}) {
  const { t } = useTranslation()
  const activity = activities?.[0]
  const title = !summary ? processGroupTitle(t, activities)
    : summary === "failed" ? t("chat.modelAttempts.failed")
    : summary === "beforeApproval" ? t("presentation.processBeforeApproval")
    : summary === "cancelledWithFailures" ? t("presentation.stoppedWithFailures")
    : summary === "cancelled" ? t("chat.turnState.cancelled")
    : duration ? t("presentation.processDuration", { duration }) : t("presentation.processCompleted")
  return <button type="button" aria-expanded={expanded} aria-controls={controls}
    disabled={disabled} onClick={onToggle} data-chat-process-toggle data-chat-turn-summary={summary ? true : undefined}
    data-chat-turn-state={summary === "cancelled" || summary === "cancelledWithFailures" ? "cancelled" : undefined}
    data-process-activity={activity}
    className={cn("focus-visible:outline-2 focus-visible:outline-ring",
      summary ? "chat-turn-summary" : "chat-process-disclosure chat-process-group-trigger")}>
    {!summary && <ChatProcessRowIcon>
      {activity === "context" ? <IconContextInjectionOutlineRegular size={14} />
        : activity === "analysis" ? <BrainCircuitIcon />
          : activity ? <ToolActionIcon kind={activity} /> : <ListTreeIcon />}
    </ChatProcessRowIcon>}
    <span className="chat-process-ellipsis" title={summary ? undefined : title}>{title}</span>
    {summary && <ChevronDownIcon aria-hidden="true" className={cn("ms-1 size-3.5 shrink-0 motion-safe:transition-transform", expanded && "rotate-180")} />}
  </button>
}
