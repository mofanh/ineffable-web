import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { ArrowUpIcon, ChevronRightIcon, CloudIcon, MonitorIcon, MoreHorizontalIcon, TerminalIcon, UsersIcon } from "lucide-react"
import { useAppHeader } from "@/app/shell/app-header-context"
import { PathLabel } from "@/app/dsh/document-primitives.js"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useAuthSession, useConversationSession, useWorkspaceSession } from "@/features/auth/app-session"
import { listSandboxWorkspaceEnvironments } from "@/lib/api/api-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { normalizeAppError } from "@/lib/app/api-errors"
import { type FileTarget } from "@/app/dsh/resource-address"
import { OpenResource } from "@/app/dsh/resource-actions"
import { useWorkbenchTerminal } from "../hooks/use-workbench-terminal"
import { MachineMarkdown } from "./machine-markdown"
import { readMachinePage, type MachineFileOperation, type MachineFilePage } from "../api/sandbox-file-browser"
import { FileBrowserMessage, FileEntryIcon, FileRefreshButton } from "./file-browser-ui"
import styles from "./file-browser.module.css"

export function FileLocations() {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const { workspaces } = useWorkspaceSession()
  const { conversations, currentConversationId, workingDirectories } = useConversationSession()
  const terminal = useWorkbenchTerminal()
  const [machineWorkspace, setMachineWorkspace] = useState("")
  const machineScope = workspaces.some(space => space.id === machineWorkspace) ? machineWorkspace : null
  const machines = useApiResource({
    enabled: !!accessToken,
    cacheKey: ["sandbox-environments", currentSessionId, machineScope],
    load: useCallback(() => listSandboxWorkspaceEnvironments(accessToken, machineScope), [accessToken, machineScope]),
  })
  const providers = new Map(machines.data?.providers.map(provider => [provider.provider_id, provider]))
  const environments = machines.data?.environments.map(env => ({
    env,
    name: providers.get(env.provider_id)?.display_name || env.environment_id,
  })) ?? []
  const names = new Map<string, number>()
  for (const { name } of environments) names.set(name, (names.get(name) ?? 0) + 1)
  const directoryId = conversations.find(item => item.id === currentConversationId)?.working_directory_id
  const directory = workingDirectories.find(item => item.id === directoryId)
  const currentDirectory = directory && environments.some(({ env }) => env.environment_id === directory.environment_id)
    ? directory : undefined

  return (
    <div className={styles.browser} data-file-locations>
      <section className={styles.group} aria-label={t("fileBrowser.spaces")}>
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
      </section>
      <section className={styles.group} aria-label={t("fileBrowser.machines")}>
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
          {environments.map(({ env, name }) => {
            const label = (names.get(name) ?? 0) > 1 ? name + " · " + env.environment_id.slice(-8) : name
            return <li key={env.environment_id} className={styles.row}>
              <OpenResource className={styles.action} title={label}
                target={{ kind: "machine", environment: env.environment_id, directory: true, path: "." }}>
                <MonitorIcon size={16} className={styles.icon} aria-hidden="true" />
                <span className={styles.name}>{label}</span>
                <span className={styles.detail}>{t([
                  "fileBrowser.machineStatus." + env.status, "fileBrowser.machineStatus.unknown",
                ])}</span>
                <ChevronRightIcon size={14} className={styles.icon} aria-hidden="true" />
              </OpenResource>
              {terminal.available && <button type="button" className={styles.toolbarButton + " " + styles.rowTool}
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
      </section>
    </div>
  )
}

type Machine = Extract<FileTarget, { kind: "machine" }>

function isPathSegment(name: string) {
  return name !== "" && name !== "." && name !== ".." && !name.includes("/") && !name.includes("\\")
}

export function MachineFiles({ target }: { target: Machine }) {
  const { t } = useTranslation()
  const { setHeaderContent } = useAppHeader()
  const { accessToken } = useAuthSession()
  const initial = useMemo<MachineFileOperation>(
    () =>
      target.directory
        ? { operation: "list_dir", path: target.path, limit: 100 }
        : { operation: "read_file", path: target.path, offset: 1, limit: 200 },
    [target.directory, target.path],
  )
  const [request, setRequest] = useState<{ operation: MachineFileOperation; handle?: string }>({
    operation: initial,
  })
  const [page, setPage] = useState<MachineFilePage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const isRelative = target.path === "." || (!/^[a-z]:/i.test(target.path) && target.path.split("/").every(isPathSegment))
  const atRoot = target.path === "."
  const slash = target.path.lastIndexOf("/")
  const parent = isRelative && !atRoot ? (slash < 0 ? "." : target.path.slice(0, slash)) : undefined
  const loading = !page && !error
  const pathLabel = atRoot ? t("sidebarDirectory.root") : target.path
  const resetListing = useCallback(() => setRequest({ operation: initial }), [initial])
  useLayoutEffect(() => {
    setHeaderContent({
      leading: <>
        {target.directory && parent !== undefined && <OpenResource
          className={styles.toolbarButton}
          aria-label={t("sidebarDirectory.parent")} title={t("sidebarDirectory.parent")}
          target={{ kind: "machine", environment: target.environment, directory: true, path: parent }}>
          <ArrowUpIcon size={15} aria-hidden="true" />
        </OpenResource>}
        <PathLabel path={pathLabel} />
      </>,
      trailing: target.directory && <FileRefreshButton onRefresh={resetListing} disabled={loading || page?.kind === "pending"} />,
    })
    return () => setHeaderContent(null)
  }, [setHeaderContent, target.directory, target.environment, pathLabel, parent, resetListing, loading, page?.kind, t])
  useEffect(() => {
    const controller = new AbortController()
    setPage(null)
    setError(null)
    if (accessToken)
      void readMachinePage(
        accessToken,
        target.environment,
        request.operation,
        controller.signal,
        request.handle,
      ).then(
        (value) => {
          if (!controller.signal.aborted) setPage(value)
        },
        (cause) => {
          if (!controller.signal.aborted) setError(normalizeAppError(cause).message)
        },
      )
    return () => controller.abort()
  }, [accessToken, target.environment, request])
  return (
    <section className={target.directory ? styles.browser : "min-w-0"} data-machine-files={target.directory ? "directory" : "document"}>
      {error && (
        <FileBrowserMessage error onRetry={() => setRequest({ ...request })}>{error}</FileBrowserMessage>
      )}
      {loading && <FileBrowserMessage>{t("common.loading")}</FileBrowserMessage>}
      {page?.kind === "pending" && (
        <Button
          variant="outline"
          onClick={() => setRequest({ operation: request.operation, handle: page.handle })}
        >
          {t("workbench.resumeRead")}
        </Button>
      )}
      {page?.kind === "list_dir" && (
        <>
          {page.entries.length === 0 && (
            <FileBrowserMessage>{t("interaction.emptyDirectory")}</FileBrowserMessage>
          )}
          <ul className={styles.list}>
            {page.entries.map(entry => {
              // Browsed subdirectories stay relative to the Sandbox root so that
              // "Parent folder" can safely return to that root.
              const path = entry.is_dir && isRelative && isPathSegment(entry.name)
                ? (atRoot ? entry.name : target.path + "/" + entry.name)
                : entry.path
              return <li key={entry.path} className={styles.row}>
                <OpenResource className={styles.action} title={entry.name} target={{ ...target, directory: entry.is_dir, path }}>
                  <FileEntryIcon name={entry.name} directory={entry.is_dir} />
                  <span className={styles.name}>{entry.name}</span>
                </OpenResource>
              </li>
            })}
          </ul>
          <div className="flex gap-1">
            {request.operation.operation === "list_dir" && request.operation.cursor && (
              <Button size="sm" variant="ghost" onClick={resetListing}>{t("fileReferences.firstPage")}</Button>
            )}
            {page.next_cursor && initial.operation === "list_dir" && (
              <Button size="sm" variant="ghost"
                onClick={() => setRequest({ operation: { ...initial, cursor: page.next_cursor } })}>
                {t("common.loadMore")}
              </Button>
            )}
          </div>
        </>
      )}
      {page?.kind === "read_file" && (
        <>
          {/\.(md|markdown)$/i.test(target.path) ? (
            <MachineMarkdown environment={target.environment} path={target.path} content={page.content} />
          ) : (
            <pre className="whitespace-pre-wrap break-words px-3 py-2 font-mono text-sm">{page.content}</pre>
          )}
          {page.next && (
            <Button
              variant="outline"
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
    </section>
  )
}
