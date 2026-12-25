import { useState } from "react"
import { useHistoryRows, HistoryReadStatus } from "./use-history-rows"
import { mapConversationMessagesToEntries } from "../model/chat-history"
import { projectChatApprovals } from "../model/chat-approval-rows"
import { CheckIcon, ChevronRightIcon, Loader2Icon, ShieldAlertIcon, XIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import type { ToolCallView } from "../chat-pane-state"
import type { ApprovalEntry } from "../gateway-chat-types"
import { hasOriginalApprovalTarget } from "../model/chat-parsing"
import { PluginInstallDetails } from "./plugin-install-details"
import { PersonalPluginLinks } from "@/features/plugins/personal-plugin-links"
import { getToolCallPresentation } from "../model/tool-call-presentation"

export function ToolApprovalCard({ entry, tools, accessToken, canRespond, onApprove, onReject }: {
  entry: ApprovalEntry
  accessToken?: string | null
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
  const [expanded, setExpanded] = useState(false)
  const batch = entry.historyBatch
  const read = useHistoryRows(accessToken, decision && expanded && batch ? [batch] : [])
  const records = batch && read.rows.get(batch.marker)
  if (records) {
    const entries = mapConversationMessagesToEntries(records.map(row => ({ ...row, timeline_unit_id: entry.id })))
    const approval = entries.find(item => item.role === "approval" && item.id === entry.id)
    if (approval?.role === "approval") {
      tools = projectChatApprovals(entries, new Map()).toolsByApproval.get(entry.id)
      entry = { ...entry, operations: approval.operations }
    }
  }
  if (!decision && !canRespond && entry.pluginInstall === null) return null
  const StatusIcon = entry.status === "approved" ? CheckIcon : entry.status === "rejected" ? XIcon : ShieldAlertIcon
  // Use the resolved operation and frozen arguments even before history arrives.
  // Older needs without structured operations keep their original tool details.
  const required = entry.operations
  const operations = new Map(required?.map(op => [op.callId, op]))
  const peers = required && tools?.filter(tool => tool.protocolId && !operations.has(tool.protocolId))
  const originals = new Map(tools?.map(tool => [tool.protocolId, tool]))
  const resolved = required?.map(({ callId, name, input }): ToolCallView =>
    ({ id: callId, name, input, output: "", status: "waiting" }))
  const requests = (resolved ?? tools ?? []).map(tool => {
    const operation = operations.get(tool.id)
    const original = operation && originals.get(operation.callId)
    // An older delegated operation only identifies its provider in the original
    // request. A partial history page must not enable consent to an unknown target.
    const needsOriginal = !!operation && !operation.providerId && operation.action !== operation.name
    const missingTarget = needsOriginal && (!original || original.name !== operation.action ||
      !hasOriginalApprovalTarget(operation.action, original.input, operation.input))
    return { tool, operation, original, needsOriginal, missingTarget, view: getToolCallPresentation({ ...tool, output: "" }) }
  })
  const install = entry.pluginInstall
  const missingTarget = requests.some(request => request.missingTarget)
  const summary = requests.length === 1
    ? requests[0].view.terminalCommand?.command || requests[0].view.title
    : required ? required.map(tool => tool.name).join(" · ") : entry.action
  const details = (
    <div className="min-w-0 space-y-1.5 text-sm text-foreground">
      {!required && <p className="whitespace-pre-wrap wrap-anywhere leading-6">{entry.action}</p>}
      {requests.map(({ tool, view, operation, original, needsOriginal }) => (
        <div key={tool.id} className="min-w-0 space-y-1">
          {required ? <p className="wrap-anywhere leading-6">{view.title}
            {tool.name !== view.title && <span className="ms-2 text-xs text-muted-foreground">{tool.name}</span>}
          </p> : tool.name !== entry.action && <p className="wrap-anywhere text-xs text-muted-foreground">{tool.name}</p>}
          {operation?.providerId && <p className="wrap-anywhere text-xs text-muted-foreground">
            {t("chat.messages.approvalSource")} <bdi>{operation.providerId}</bdi>
            {operation.capabilityId && operation.capabilityId !== tool.name && <> · <bdi>{operation.capabilityId}</bdi></>}
          </p>}
          {!required && view.terminalCommand?.cwd && <p className="wrap-anywhere font-mono text-xs text-muted-foreground">{view.terminalCommand.cwd}</p>}
          <pre className="max-h-56 overflow-auto rounded-md bg-muted px-2.5 py-2 text-xs whitespace-pre-wrap wrap-anywhere">
            {required ? tool.input : view.terminalCommand?.command || tool.input}
          </pre>
          {original && (!operation?.providerId || original.name !== tool.name) && <details open={needsOriginal} className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">{t("chat.messages.approvalOriginal")}</summary>
            <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap wrap-anywhere">{original.name} {original.input}</pre>
          </details>}
        </div>
      ))}
      {!!peers?.length && <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">{t("chat.messages.approvalPeers", { n: peers.length })}</summary>
        {peers.map(tool => <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap wrap-anywhere" key={tool.id}>
          {tool.name} {tool.input}
        </pre>)}
      </details>}
      {entry.executionSessionId && <p className="wrap-anywhere font-mono text-[11px] text-muted-foreground">
        session {entry.executionSessionId}
      </p>}
    </div>
  )
  return <div data-chat-row-key={entry.id} data-chat-entry-role="approval" className="min-w-0">
    {decision ? (
      <details onToggle={event => setExpanded(event.currentTarget.open)} className="group min-w-0 text-xs text-muted-foreground">
        <summary className="flex min-h-6 cursor-pointer list-none items-center gap-2 rounded-sm focus-visible:outline-2 focus-visible:outline-ring">
          <StatusIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="shrink-0 font-medium">{decision}</span>
          <span className="truncate">{summary}</span>
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 group-open:rotate-90" />
        </summary>
        <div className="mt-1 ps-5"><HistoryReadStatus read={read} />{(!batch || records) && details}</div>
      </details>
    ) : (
      <div className="space-y-2 rounded-xl border border-border bg-muted/20 px-4 py-3">
        <p className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400">
          <ShieldAlertIcon aria-hidden="true" className="size-4 shrink-0" />
          {t("chat.messages.approvalWaiting")}
        </p>
        {install ? <PluginInstallDetails install={install} /> : install === null
          ? <p role="alert" className="text-sm wrap-anywhere">{t("packages.invalidDelivery")}</p> : details}
        {install === undefined && missingTarget && <p role="status" className="text-xs text-muted-foreground">{t("chat.messages.approvalMissingTarget")}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" className={install ? "h-auto max-w-full whitespace-normal wrap-anywhere max-md:min-h-11" : undefined}
            disabled={busy || !canRespond || install === null || (!install && missingTarget)} onClick={() => onApprove(entry.id)}>
            {entry.status === "approving" ? <Loader2Icon className="size-3.5 animate-spin" /> : <CheckIcon className="size-3.5" />}
            {install ? t(install.previousVersion ? "packages.confirmUpgrade" : "packages.confirmInstall") : t("chat.messages.approve")}
          </Button>
          <Button type="button" size="sm" variant="outline" className={install ? "max-md:min-h-11" : undefined} disabled={busy || !canRespond} onClick={() => onReject(entry.id)}>
            {entry.status === "rejecting" ? <Loader2Icon className="size-3.5 animate-spin" /> : <XIcon className="size-3.5" />}
            {t("chat.messages.reject")}
          </Button>
        </div>
      </div>
    )}
    {entry.status === "approved" && entry.packageTarget && <PersonalPluginLinks {...entry.packageTarget} />}
    {entry.error && <p role="alert" className="mt-1 wrap-anywhere text-xs text-destructive">{entry.error}</p>}
  </div>
}
