import { CheckIcon, ChevronRightIcon, Loader2Icon, ShieldAlertIcon, XIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import type { ToolCallView } from "../chat-pane-state"
import type { ApprovalEntry } from "../gateway-chat-types"
import { getToolCallPresentation } from "../model/tool-call-presentation"

export function ToolApprovalCard({ entry, tools, canRespond, onApprove, onReject }: {
  entry: ApprovalEntry
  tools?: ToolCallView[]
  canRespond: boolean
  onApprove: (id: string) => void
  onReject: (id: string) => void
}) {
  const { t } = useTranslation()
  const busy = entry.status === "approving" || entry.status === "rejecting"
  const decision = entry.status === "approved" ? t("chat.messages.approvalAccepted")
    : entry.status === "rejected" ? t("chat.messages.rejected")
    : entry.status === "dismissed" ? t("chat.messages.approvalDismissed") : null
  const StatusIcon = entry.status === "approved" ? CheckIcon : entry.status === "rejected" ? XIcon : ShieldAlertIcon
  // Describe the submitted input even if a not-started result contains JSON.
  const requests = tools?.map(tool => ({ tool, terminal: getToolCallPresentation({ ...tool, output: "" }).terminalCommand }))
  const summary = requests?.length === 1 ? requests[0].terminal?.command || entry.action : entry.action
  const details = (
    <div className="min-w-0 space-y-1.5 text-sm text-foreground">
      <p className="whitespace-pre-wrap wrap-anywhere leading-6">{entry.action}</p>
      {requests?.map(({ tool, terminal }) => (
        <div key={tool.id} className="min-w-0 space-y-1">
          {tool.name !== entry.action && <p className="wrap-anywhere text-xs text-muted-foreground">{tool.name}</p>}
          {terminal?.cwd && <p className="wrap-anywhere font-mono text-xs text-muted-foreground">{terminal.cwd}</p>}
          <pre className="max-h-56 overflow-auto rounded-md bg-muted px-2.5 py-2 text-xs whitespace-pre-wrap wrap-anywhere">
            {terminal?.command || tool.input}
          </pre>
        </div>
      ))}
      {entry.executionSessionId && <p className="wrap-anywhere font-mono text-[11px] text-muted-foreground">
        session {entry.executionSessionId}
      </p>}
    </div>
  )
  return <div data-chat-row-key={entry.id} data-chat-entry-role="approval" className="min-w-0">
    {decision ? (
      <details className="group min-w-0 text-xs text-muted-foreground">
        <summary className="flex min-h-6 cursor-pointer list-none items-center gap-2 rounded-sm focus-visible:outline-2 focus-visible:outline-ring">
          <StatusIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="shrink-0 font-medium">{decision}</span>
          <span className="truncate">{summary}</span>
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 group-open:rotate-90" />
        </summary>
        <div className="mt-1 ps-5">{details}</div>
      </details>
    ) : (
      <div className="space-y-2 rounded-xl border border-border bg-muted/20 px-4 py-3">
        <p className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400">
          <ShieldAlertIcon aria-hidden="true" className="size-4 shrink-0" />
          {t("chat.messages.approvalWaiting")}
        </p>
        {details}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" disabled={busy || !canRespond} onClick={() => onApprove(entry.id)}>
            {entry.status === "approving" ? <Loader2Icon className="size-3.5 animate-spin" /> : <CheckIcon className="size-3.5" />}
            {t("chat.messages.approve")}
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={busy || !canRespond} onClick={() => onReject(entry.id)}>
            {entry.status === "rejecting" ? <Loader2Icon className="size-3.5 animate-spin" /> : <XIcon className="size-3.5" />}
            {t("chat.messages.reject")}
          </Button>
        </div>
      </div>
    )}
    {entry.error && <p role="alert" className="mt-1 wrap-anywhere text-xs text-destructive">{entry.error}</p>}
  </div>
}
