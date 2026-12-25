import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { Link } from "react-router-dom"
import { ChevronRightIcon, CloudIcon, MonitorIcon, MoreHorizontalIcon, TerminalIcon, UsersIcon } from "lucide-react"
import { useAppHeader } from "@/app/shell/app-header-context"
import { PathLabel } from "@/app/dsh/document-primitives.js"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useAuthSession, useConversationSession, useWorkspaceSession } from "@/features/auth/app-session"
import { listSandboxWorkspaceEnvironments } from "@/lib/api/api-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { sandboxEnvironmentChoices } from "@/lib/app/sandbox-environments"
import { normalizeAppError } from "@/lib/app/api-errors"
import { type FileTarget } from "@/app/dsh/resource-address"
import { OpenResource } from "@/app/dsh/resource-actions"
import { useWorkbenchTerminal } from "../hooks/use-workbench-terminal"
import { MachineMarkdown } from "./machine-markdown"
import { SourceDocumentPreview } from "./source-document-preview"
import { readMachinePage, type MachineFileOperation, type MachineFilePage } from "../api/sandbox-file-browser"
import { FileBrowserMessage, FileEntryIcon, FileRefreshButton } from "./file-browser-ui"
import styles from "./file-browser.module.css"

export function FileLocations({ terminalForeground, workspaceAvailable = true, sandboxAvailable = true }: { terminalForeground: boolean; workspaceAvailable?: boolean; sandboxAvailable?: boolean }) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const { workspaces } = useWorkspaceSession()
  const { conversations, currentConversationId, workingDirectories } = useConversationSession()
  const terminal = useWorkbenchTerminal(undefined, terminalForeground && sandboxAvailable)
  const [machineWorkspace, setMachineWorkspace] = useState("")
  const machineScope = workspaces.some(space => space.id === machineWorkspace) ? machineWorkspace : null
  const machines = useApiResource({
    enabled: !!accessToken && sandboxAvailable,
    cacheKey: ["sandbox-environments", currentSessionId, machineScope],
    load: useCallback(() => listSandboxWorkspaceEnvironments(accessToken, machineScope), [accessToken, machineScope]),
  })
  const environments = sandboxEnvironmentChoices(machines.data)
  const names = new Map<string, number>()
  for (const { label } of environments) names.set(label, (names.get(label) ?? 0) + 1)
  const directoryId = conversations.find(item => item.id === currentConversationId)?.working_directory_id
  const directory = workingDirectories.find(item => item.id === directoryId)
  const currentDirectory = directory && environments.some(item => item.environmentId === directory.environment_id)
    ? directory : undefined

  return (
    <div className={styles.browser} data-file-locations>
      {workspaceAvailable && <section className={styles.group} aria-label={t("fileBrowser.spaces")}>
        <div className={styles.groupHeader}>
          <h2>{t("fileBrowser.spaces")}</h2>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={styles.toolbarButton} aria-label={t("interaction.spaceMenu")} title={t("interaction.spaceMenu")}>
                <MoreHorizontalIcon size={16} aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild><Link to="/team-spaces">{t("interaction.manageSpaces")}</Link></DropdownMenuItem>
              <DropdownMenuItem asChild><Link to="/team-spaces/new">{t("shell.breadcrumbs.createSpace")}</Link></DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <ul className={styles.list}>
          {workspaces.map(space => {
            const personal = space.workspace_type === "personal"
            const Icon = personal ? CloudIcon : UsersIcon
            const typeLabel = t(personal ? "workspace.labels.personalSpace" : "shell.breadcrumbs.teamSpaces")
            return <li className={styles.row} key={space.id}>
              <OpenResource className={styles.action} title={space.name} aria-label={space.name} aria-description={typeLabel}
                target={{ kind: "workspace", workspace: space.id, path: "" }}>
                <Icon size={16} className={styles.icon} aria-hidden="true" />
                <span className={styles.name}>{space.name}</span>
                <span className={styles.detail} aria-hidden="true">{typeLabel}</span>
                <ChevronRightIcon size={14} className={styles.icon} aria-hidden="true" />
              </OpenResource>
            </li>
          })}
        </ul>
        {workspaces.length === 0 && <FileBrowserMessage>{t("fileBrowser.emptySpaces")}</FileBrowserMessage>}
      </section>}
      {sandboxAvailable && <section className={styles.group} aria-label={t("fileBrowser.machines")}>
        <div className={styles.groupHeader}>
          <h2 className="shrink-0">{t("fileBrowser.machines")}</h2>
          <div className={styles.groupActions}>
            {workspaces.length > 0 && <select aria-label={t("builtin.location")} className={styles.scope}
              value={machineScope ?? ""} onChange={event => setMachineWorkspace(event.target.value)}>
              <option value="">{t("builtin.personalMachines")}</option>
              {workspaces.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}
            </select>}
            <FileRefreshButton onRefresh={machines.reload} disabled={machines.isLoading || machines.isRefreshing} />
          </div>
        </div>
        <ul className={styles.list} aria-busy={machines.isLoading || machines.isRefreshing}>
          {currentDirectory && currentDirectory.path !== "." && <li className={styles.row}>
            <OpenResource className={styles.action} title={currentDirectory.path}
              target={{ kind: "machine", environment: currentDirectory.environment_id, directory: true, path: currentDirectory.path }}>
              <FileEntryIcon name={currentDirectory.title} directory />
              <span className={styles.name}>{currentDirectory.title}</span>
              <span className={styles.detail}>{t("fileBrowser.currentDirectory")}</span>
              <ChevronRightIcon size={14} className={styles.icon} aria-hidden="true" />
            </OpenResource>
          </li>}
          {environments.map(({ environment: env, label: name, availability, status }) => {
            const label = (names.get(name) ?? 0) > 1 ? name + " · " + env.environment_id.slice(-8) : name
            return <li key={env.environment_id} className={styles.row}>
              <OpenResource className={styles.action} title={label}
                target={{ kind: "machine", environment: env.environment_id, directory: true, path: "." }}>
                <MonitorIcon size={16} className={styles.icon} aria-hidden="true" />
                <span className={styles.name}>{label}</span>
                <span className={styles.detail}>{availability === "unavailable" ? t("sandboxMachine.unavailable") : t([
                  "fileBrowser.machineStatus." + status, "fileBrowser.machineStatus.unknown",
                ])}</span>
                <ChevronRightIcon size={14} className={styles.icon} aria-hidden="true" />
              </OpenResource>
              {terminal.available && availability === "ready" && <button type="button" className={styles.toolbarButton + " " + styles.rowTool}
                disabled={terminal.starting} aria-label={t("sessionPanel.terminal") + " · " + label}
                title={t("sessionPanel.terminal") + " · " + label}
                onClick={() => void terminal.start(env.environment_id)}>
                <TerminalIcon size={15} aria-hidden="true" />
              </button>}
            </li>
          })}
        </ul>
        {machines.error
          ? <FileBrowserMessage error onRetry={machines.reload}>{machines.error.message}</FileBrowserMessage>
          : machines.isLoading || machines.state === "idle"
            ? <FileBrowserMessage>{t("common.loading")}</FileBrowserMessage>
            : environments.length === 0 && <FileBrowserMessage>{t("fileBrowser.emptyMachines")}</FileBrowserMessage>}
        {terminal.failure && <FileBrowserMessage error>{terminal.failure}</FileBrowserMessage>}
      </section>}
      {!workspaceAvailable && !sandboxAvailable && <FileBrowserMessage>{t("workbenchPlugins.sourceDisabled")}</FileBrowserMessage>}
    </div>
  )
}

type Machine = Extract<FileTarget, { kind: "machine" }>
type MachineEntry = Extract<MachineFilePage, { kind: "list_dir" }>["entries"][number]
type MachinePage = Exclude<MachineFilePage, { kind: "pending" }>

function MachineTreeEntry({ entry, environment, depth }: {
  entry: MachineEntry
  environment: string
  depth: number
}) {
  const [expanded, setExpanded] = useState(false)
  const target: Machine = { kind: "machine", environment, directory: entry.is_dir, path: entry.path }
  const label = <>
    <FileEntryIcon name={entry.name} directory={entry.is_dir} expanded={expanded} />
    <span className={styles.name}>{entry.name}</span>
  </>
  const className = styles.action + " " + styles.treeAction
  return <li>
    <div className={styles.row}>
      {entry.is_dir
        ? <button type="button" className={className} aria-expanded={expanded} title={entry.name}
            onClick={() => setExpanded(open => !open)}>{label}</button>
        : <OpenResource className={className} title={entry.name} target={target}>{label}</OpenResource>}
    </div>
    {entry.is_dir && expanded && <MachineFiles target={target} depth={depth + 1} />}
  </li>
}

export function MachineFiles({ target, depth = 0 }: { target: Machine; depth?: number }) {
  const { t } = useTranslation()
  const { setHeaderContent } = useAppHeader()
  const { accessToken } = useAuthSession()
  const initial = useMemo<MachineFileOperation>(
    () => target.directory
      ? { operation: "list_dir", path: target.path, limit: 100 }
      : { operation: "read_file", path: target.path, offset: 1, limit: 200 },
    [target.directory, target.path],
  )
  const [request, setRequest] = useState<{ operation: MachineFileOperation; handle?: string }>({ operation: initial })
  const [page, setPage] = useState<MachinePage | null>(null)
  const [handle, setHandle] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const previousToken = useRef(accessToken)
  const previousOperation = useRef(request.operation)
  const refresh = useCallback(() => {
    setRequest(current => ({ operation: initial.operation === "list_dir" ? initial : current.operation }))
  }, [initial])
  const pathLabel = target.path === "." ? t("sidebarDirectory.root") : target.path

  useLayoutEffect(() => {
    if (depth !== 0) return
    setHeaderContent({
      leading: <PathLabel path={pathLabel} />,
      trailing: <FileRefreshButton onRefresh={refresh} disabled={loading || !!handle} />,
    })
    return () => setHeaderContent(null)
  }, [setHeaderContent, depth, pathLabel, refresh, loading, handle])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setHandle(null)
    setError(null)
    if (previousToken.current !== accessToken ||
        (!target.directory && previousOperation.current !== request.operation)) setPage(null)
    previousToken.current = accessToken
    previousOperation.current = request.operation
    if (accessToken) {
      // A mount may be discarded in this commit. Let cleanup abort it before
      // readMachinePage checks the signal and creates a server execution.
      void Promise.resolve().then(() =>
        readMachinePage(accessToken, target.environment, request.operation, controller.signal, request.handle))
        .then(result => {
          if (controller.signal.aborted) return
          if (result.kind === "pending") setHandle(result.handle)
          else setPage(previous => {
            if (result.kind !== "list_dir" || previous?.kind !== "list_dir" ||
                request.operation.operation !== "list_dir" || !request.operation.cursor) return result
            const entries = new Map(previous.entries.map(entry => [entry.path, entry]))
            for (const entry of result.entries) entries.set(entry.path, entry)
            return { ...result, entries: [...entries.values()] }
          })
          setLoading(false)
        }, cause => {
          if (controller.signal.aborted) return
          setPage(null)
          setError(normalizeAppError(cause).message)
          setLoading(false)
        })
    }
    return () => controller.abort()
  }, [accessToken, target.directory, target.environment, request])

  return (
    <div className={depth === 0 && target.directory ? styles.browser : "min-w-0"}
      data-machine-files={depth === 0 ? (target.directory ? "directory" : "document") : undefined}
      style={{ "--file-depth": depth } as CSSProperties} aria-busy={loading}>
      {error && <FileBrowserMessage error onRetry={() => setRequest({ ...request })}>{error}</FileBrowserMessage>}
      {loading && <FileBrowserMessage>{t("common.loading")}</FileBrowserMessage>}
      {handle && (
        <Button size="sm" variant="ghost" className={styles.treeAction}
          onClick={() => setRequest({ operation: request.operation, handle })}>
          {t("workbench.resumeRead")}
        </Button>
      )}
      {page?.kind === "list_dir" && (
        <>
          {!loading && !handle && page.entries.length === 0 && (
            <FileBrowserMessage>{t("interaction.emptyDirectory")}</FileBrowserMessage>
          )}
          <ul className={styles.list}>
            {page.entries.map(entry => <MachineTreeEntry
              key={entry.path} entry={entry} environment={target.environment} depth={depth} />)}
          </ul>
          {page.next_cursor && !handle && initial.operation === "list_dir" && (
            <Button size="sm" variant="ghost" disabled={loading} className={styles.treeAction}
              onClick={() => setRequest({ operation: { ...initial, cursor: page.next_cursor } })}>
              {t("common.loadMore")}
            </Button>
          )}
        </>
      )}
      {page?.kind === "read_file" && (
        <>
          {page.content.includes("\0") ? (
            <FileBrowserMessage>{t("fileReferences.previewUnavailable")}</FileBrowserMessage>
          ) : /\.(md|markdown)$/i.test(target.path) ? (
            <MachineMarkdown environment={target.environment} path={target.path} content={page.content} />
          ) : (
            <SourceDocumentPreview path={target.path} content={page.content} startLine={page.startLine} />
          )}
          {page.next && (
            <Button
              variant="outline"
              disabled={loading || !!handle}
              onClick={() =>
                setRequest({
                  operation: { operation: "read_file", path: target.path, limit: 200, ...page.next! },
                })
              }
            >
              {t("common.loadMore")}
            </Button>
          )}
        </>
      )}
    </div>
  )
}
