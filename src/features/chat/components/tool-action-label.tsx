import { BookOpenIcon, CircleHelpIcon, ExternalLinkIcon, FilePenLineIcon, FileSearchIcon, FileTextIcon, GlobeIcon,
  ImageIcon, ListTreeIcon, PencilIcon, SearchIcon, TerminalSquareIcon, UsersIcon, WrenchIcon } from "lucide-react"
import type { ToolCallAction, ToolProcessActivity } from "../model/tool-call-presentation"

const icons = {
  read: FileTextIcon,
  image: ImageIcon,
  write: FilePenLineIcon,
  edit: PencilIcon,
  list: ListTreeIcon,
  search: SearchIcon,
  stat: FileSearchIcon,
  terminal: TerminalSquareIcon,
  webSearch: GlobeIcon,
  webFetch: ExternalLinkIcon,
  skill: BookOpenIcon,
  subagent: UsersIcon,
  question: CircleHelpIcon,
  tool: WrenchIcon,
}

export function ToolActionIcon({ kind }: { kind: ToolProcessActivity }) {
  const Icon = icons[kind]
  return <Icon aria-hidden="true" className="size-3.5 shrink-0" />
}

/** A label inside the existing disclosure button, never an unverified file link. */
export function ToolActionLabel({ action }: { action: ToolCallAction }) {
  return <span className="chat-tool-action">
    <span data-tool-action title={action.label} className="chat-process-ellipsis">{action.label}</span>
    {action.target ? <span className="chat-process-meta">
      {" "}
      <span data-tool-target data-target-kind={action.kind} title={action.target} className="chat-process-ellipsis">
        {action.kind === "terminal" && !action.targetIsDescription ? <code>{action.target}</code> : action.target}
      </span>
    </span> : null}
  </span>
}
