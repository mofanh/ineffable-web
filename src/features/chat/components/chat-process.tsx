import * as React from "react"
import { ChevronDownIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import type { AssistantProcessGroup } from "../model/assistant-process"
import { projectAgentReportTurns } from "../model/agent-report-turns"
import type { ChatEntry } from "../gateway-chat-types"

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
        if (row?.chatRowKey && (row.chatEntryRole === "assistant" || row.chatEntryRole === "agent-report")) {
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
  return React.useMemo(() => projectAgentReportTurns(entries, interacting), [entries, interacting])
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
  return { isExpanded, toggle }
}

export function ChatTurnSummary({ duration }: { duration: string | null }) {
  const { t } = useTranslation()
  return <div className="chat-turn-summary" data-chat-turn-summary>
    <span className="chat-process-ellipsis">{duration ? t("presentation.processDuration", { duration }) : t("presentation.processCompleted")}</span>
  </div>
}

export function ChatProcessButton({ expanded, disabled, completed, duration, summary, controls, onToggle }: {
  expanded: boolean
  disabled: boolean
  completed: boolean
  duration?: string | null
  summary?: AssistantProcessGroup["summary"]
  controls?: string
  onToggle: (event: React.MouseEvent<HTMLButtonElement>) => void
}) {
  const { t } = useTranslation()
  return <button type="button" aria-expanded={expanded} aria-controls={controls}
    disabled={disabled} onClick={onToggle} data-chat-process-toggle data-chat-turn-summary={completed || undefined}
    className={cn("focus-visible:outline-2 focus-visible:outline-ring",
      completed ? "chat-turn-summary" : "flex max-w-full items-center py-1 text-left text-xs text-muted-foreground hover:text-foreground disabled:cursor-default")}>
    <span className="chat-process-ellipsis">{duration ? t("presentation.processDuration", { duration }) : t(completed ? "presentation.processCompleted" : `presentation.${summary ?? "process"}`)}</span>
    <ChevronDownIcon aria-hidden="true" className={cn("ms-1 size-3.5 shrink-0 motion-safe:transition-transform", expanded && "rotate-180")} />
  </button>
}
