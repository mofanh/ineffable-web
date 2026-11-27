import * as React from "react"
import { ChevronDownIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import type { AssistantProcessGroup } from "../model/assistant-process"
import { projectAgentReportTurns } from "../model/agent-report-turns"
import type { ChatEntry } from "../gateway-chat-types"
import "./chat-conversation-presentation.css"

// A bounded UI preference store per mounted panel. No message bodies or business state.
type DisclosureChoice = { expanded: boolean; autoCollapse: boolean }
type DisclosureChoices = Map<string, DisclosureChoice>
const DisclosureContext = React.createContext<DisclosureChoices | null>(null)

function rememberChoice(choices: DisclosureChoices | null, identity: string, choice: DisclosureChoice) {
  if (!choices) return
  choices.delete(identity)
  choices.set(identity, choice)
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

function hasProcessInteraction(root: HTMLElement | null, protectToggle = false) {
  const active = document.activeElement
  const selection = window.getSelection()
  return Boolean(root && ((root.contains(active) && (protectToggle || !(active instanceof Element && active.closest("[data-chat-process-toggle]")))) ||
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
      if (!disposed) setAccepted(current => complete && (current || !hasProcessInteraction(root, true)))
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

/** One controller for all groups in an assistant entry; tokens do not create
 * timers or per-group virtualizers. Automatic transitions settle before paint. */
export function useChatProcessDisclosures(groups: readonly AssistantProcessGroup[], forceOpen: boolean, rootRef: React.RefObject<HTMLDivElement | null>) {
  const sharedChoices = React.useContext(DisclosureContext)
  const [localChoices] = React.useState<DisclosureChoices>(() => new Map())
  const choices = sharedChoices ?? localChoices
  const previous = React.useRef(new Map(groups.map(group => [group.id, group.autoCollapse])))
  const [deferred, setDeferred] = React.useState<ReadonlySet<string>>(() => new Set())
  const [, rerender] = React.useReducer(value => value + 1, 0)

  React.useLayoutEffect(() => {
    if (typeof document === "undefined") return
    const root = rootRef.current
    let disposed = false
    function applyPolicies() {
      if (disposed) return
      const interacting = hasProcessInteraction(root)
      const nextDeferred = new Set<string>()
      let changed = previous.current.size !== groups.length
      for (const group of groups) {
        const old = previous.current.get(group.id)
        changed ||= old !== group.autoCollapse
        if (group.autoCollapse && (old !== true || deferred.has(group.id)) && interacting) nextDeferred.add(group.id)
      }
      previous.current = new Map(groups.map(group => [group.id, group.autoCollapse]))
      const deferredChanged = nextDeferred.size !== deferred.size || [...nextDeferred].some(id => !deferred.has(id))
      if (deferredChanged) setDeferred(nextDeferred)
      else if (changed) rerender()
    }
    const interactionEnded = () => queueMicrotask(applyPolicies)
    root?.addEventListener("focusout", interactionEnded)
    document.addEventListener("selectionchange", interactionEnded)
    applyPolicies()
    return () => {
      disposed = true
      root?.removeEventListener("focusout", interactionEnded)
      document.removeEventListener("selectionchange", interactionEnded)
    }
  }, [groups, deferred, rootRef])

  const isExpanded = (group: AssistantProcessGroup) => {
    if (forceOpen) return true
    const manual = choices.get(group.id)
    if (manual?.autoCollapse === group.autoCollapse) return manual.expanded
    // Preserve the previous DOM until the layout effect checks focus/selection.
    return !group.autoCollapse || previous.current.get(group.id) !== true || deferred.has(group.id)
  }
  const toggle = (group: AssistantProcessGroup, button: HTMLButtonElement) => {
    if (forceOpen) return
    const expanded = !isExpanded(group)
    if (!expanded) button.focus({ preventScroll: true })
    rememberChoice(choices, group.id, { expanded, autoCollapse: group.autoCollapse })
    rerender()
  }
  return { isExpanded, toggle }
}

export function ChatTurnSummary({ duration }: { duration: string | null }) {
  const { t } = useTranslation()
  return <div className="chat-turn-summary" data-chat-turn-summary>
    {duration ? t("presentation.processDuration", { duration }) : t("presentation.processCompleted")}
  </div>
}

export function ChatProcessButton({ expanded, disabled, completed, duration, controls, onToggle }: {
  expanded: boolean
  disabled: boolean
  completed: boolean
  duration?: string | null
  controls: string
  onToggle: (event: React.MouseEvent<HTMLButtonElement>) => void
}) {
  const { t } = useTranslation()
  return <button type="button" aria-expanded={expanded} aria-controls={controls}
    disabled={disabled} onClick={onToggle} data-chat-process-toggle data-chat-turn-summary={completed || undefined}
    className={cn("flex max-w-full items-center gap-1.5 rounded-sm text-left text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
      completed ? "chat-turn-summary" : "py-1 text-xs")}>
    <span>{duration ? t("presentation.processDuration", { duration }) : t(completed ? "presentation.processCompleted" : "presentation.process")}</span>
    <ChevronDownIcon aria-hidden="true" className={cn("size-3.5 shrink-0 motion-safe:transition-transform", expanded && "rotate-180")} />
  </button>
}
