import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { useDocumentTitle } from "@/features/workspace/model/document-tab-title"
import type { MachineWorkspaceFile, MachineWorkspaceObservation } from "../model/machine-workspace-observation"
import { loadActivity } from "./session-panel"
import { OpenResource } from "@/app/dsh/resource-actions"
import { Button } from "@/components/ui/button"

export function MachineWorkspaceChangesDocument({ conversation, execution }: { conversation: string; execution: string }) {
  const { currentSessionId, accessToken } = useAuthSession()
  const { currentConversationId } = useConversationSession()
  if (!currentSessionId || !accessToken || currentConversationId !== conversation) return null
  return <WorkspaceChanges key={currentSessionId} token={accessToken} conversation={conversation} execution={execution} />
}

function WorkspaceChanges({ token, conversation, execution }: { token: string; conversation: string; execution: string }) {
  const { t } = useTranslation()
  const [state, setState] = useState<{ token: string; observation: MachineWorkspaceObservation | null }>()
  const observation = state?.token === token ? state.observation : undefined
  useDocumentTitle(t("machineChanges.title"))
  useEffect(() => {
    const controller = new AbortController()
    void loadActivity(token, conversation, "commands", 0, execution, controller.signal).then(page => {
      if (!controller.signal.aborted) {
        setState({ token, observation: page.items.find(row => row.id === execution)?.workspace_observation ?? null })
      }
    }).catch(() => {
      if (!controller.signal.aborted) setState({ token, observation: null })
    })
    return () => controller.abort()
  }, [token, conversation, execution])

  if (!observation) return <p role="status" className="p-4 text-sm text-muted-foreground">
    {t(observation === null ? "fileReferences.unavailable" : "workspace.preview.loadingFile")}
  </p>
  return <article className="space-y-3 p-4" data-machine-changes={execution} aria-label={t("machineChanges.title")}>
    <p className="text-sm text-muted-foreground">{t("machineChanges.observed")}</p>
    {observation.truncated && <p role="status" className="text-sm text-muted-foreground">{t("machineChanges.truncated")}</p>}
    {observation.changes.map(change => <details key={`${change.root}/${change.path}`} className="rounded-md border">
      <summary className="cursor-pointer break-all px-3 py-2 text-sm">
        <span className="font-mono">{change.path}</span>
        <span className="ml-2 text-xs text-muted-foreground">{t(change.before ? (change.after ? "machineChanges.modified" : "machineChanges.removed") : "machineChanges.added")}</span>
      </summary>
      <p className="break-all px-3 pb-2 font-mono text-xs text-muted-foreground">{observation.roots[change.root]}</p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-2 border-t p-2">
        <FileSnapshot heading={t("machineChanges.before")} file={change.before} />
        <FileSnapshot heading={t("machineChanges.after")} file={change.after} />
      </div>
    </details>)}
  </article>
}

function FileSnapshot({ heading, file }: { heading: string; file: MachineWorkspaceFile | null }) {
  const { t } = useTranslation()
  return <section className="min-w-0 p-1 text-sm" aria-label={heading}>
    <h3 className="font-medium">{heading}</h3>
    {file ? <>
      <p className="break-all text-xs text-muted-foreground">{t("machineChanges.bytes", { count: file.size })} {file.digest && <code>{file.digest}</code>}</p>
      {file.text !== null && <pre className="mt-2 max-h-80 overflow-auto rounded bg-muted/40 p-2 font-mono text-xs">{file.text}</pre>}
    </> : <p className="text-xs text-muted-foreground">{t("machineChanges.absent")}</p>}
  </section>
}

export function RunMachineWorkspaceChanges({ token, conversation, run }: { token: string; conversation: string; run: string }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const [offset, setOffset] = useState(0)
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<{ offset: number; page: Awaited<ReturnType<typeof loadActivity>> | null }>()
  useEffect(() => {
    if (!expanded) return
    const controller = new AbortController()
    void loadActivity(token, conversation, "run_changes", offset, run, controller.signal, 10).then(page => {
      if (!controller.signal.aborted) setResult({ offset, page })
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ offset, page: null })
    })
    return () => controller.abort()
  }, [conversation, expanded, offset, revision, run, token])
  const page = result?.offset === offset ? result.page : undefined
  return <details className="chat-model-attempts" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>{t("machineChanges.runTitle")}</summary>
    {expanded && <div className="space-y-1 py-2">
      {page?.items.map(row => <OpenResource key={row.id} target={{ kind: "machine-changes", conversation, execution: row.id }}
        className="block w-full truncate rounded p-1 text-left hover:bg-muted">{row.title}</OpenResource>)}
      {!page?.items.length && <p role="status" className="text-muted-foreground">{t(page === null ? "fileReferences.unavailable" : page ? "machineChanges.empty" : "common.loading")}</p>}
      {offset > 0 && <Button size="sm" variant="ghost" onClick={() => setOffset(offset - 10)}>{t("workbenchPlugins.previous")}</Button>}
      {page?.next != null && <Button size="sm" variant="ghost" onClick={() => setOffset(page.next!)}>{t("workbenchPlugins.next")}</Button>}
      {page !== undefined && <Button size="sm" variant="ghost" onClick={() => { setResult(undefined); setRevision(value => value + 1) }}>{t("common.refresh")}</Button>}
    </div>}
  </details>
}
