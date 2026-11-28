import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { Cloud, File, Folder, Monitor, Terminal, Users } from "lucide-react"
import { useAppHeader } from "@/app/shell/app-header-context"
import { PathLabel } from "@/app/dsh/document-primitives.js"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { DataState } from "@/components/app"
import { useAuthSession, useConversationSession, useWorkspaceSession } from "@/features/auth/app-session"
import { listSandboxWorkspaceEnvironments } from "@/lib/api/api-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { normalizeAppError } from "@/lib/app/api-errors"
import { type FileTarget } from "@/app/dsh/resource-address"
import { requestApiJson } from "@/lib/api/base-client"
import { DockActions, OpenResource } from "@/app/dsh/resource-actions"
import { MachineMarkdown } from "./machine-markdown"
import { readMachinePage, type MachineFileOperation, type MachineFilePage } from "../api/sandbox-file-browser"

const row = "flex min-h-9 min-w-0 items-center gap-2 rounded px-3 py-1 text-sm hover:bg-accent"
export function FileLocations() {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const { workspaces } = useWorkspaceSession()
  const { currentConversationId } = useConversationSession()
  const dock = useContext(DockActions)
  const request = useRef<AbortController | null>(null)
  const [starting, setStarting] = useState(false)
  const [failure, setFailure] = useState("")
  useEffect(() => {
    setStarting(false)
    setFailure("")
    return () => {
      request.current?.abort()
      request.current = null
    }
  }, [currentSessionId, currentConversationId])
  async function startTerminal(environment: string) {
    if (!currentConversationId || !accessToken || !dock || request.current) return
    const controller = new AbortController()
    request.current = controller
    setStarting(true)
    setFailure("")
    try {
      const receipt = await requestApiJson<{ execution_session_id: string }>(
        "/gateway/v1/conversations/terminal",
        {
          accessToken,
          method: "POST",
          body: { conversation_id: currentConversationId, environment_id: environment },
          signal: controller.signal,
        },
      )
      if (!controller.signal.aborted)
        dock.openResource({ kind: "terminal", session: receipt.execution_session_id, environment })
    } catch (error) {
      if (!controller.signal.aborted) setFailure(normalizeAppError(error).message)
    } finally {
      if (request.current === controller) {
        request.current = null
        setStarting(false)
      }
    }
  }
  const [machineWorkspace, setMachineWorkspace] = useState("")
  const machines = useApiResource({
    enabled: !!accessToken,
    cacheKey: ["sandbox-environments", currentSessionId, machineWorkspace || null],
    load: useCallback(() => listSandboxWorkspaceEnvironments(accessToken, machineWorkspace || null), [accessToken, machineWorkspace]),
  })
  return (
    <div className="space-y-2 p-3">
      {workspaces.map((space) => (
        <OpenResource
          className={row}
          key={space.id}
          target={{ kind: "workspace", workspace: space.id, path: "" }}
        >
          {space.workspace_type === "personal" ? <Cloud size={16} /> : <Users size={16} />}
          <span>{space.name}</span>
        </OpenResource>
      ))}
      <select aria-label={t("builtin.location")} className="max-w-full rounded border p-1 text-sm" value={machineWorkspace} onChange={e=>setMachineWorkspace(e.target.value)}>
        <option value="">{t("builtin.personalMachines")}</option>{workspaces.map(space=><option key={space.id} value={space.id}>{space.name}</option>)}
      </select>
      <DataState state={machines.state} error={machines.error} onRetry={machines.reload}>
        {machines.data?.environments.map((env) => {
          const provider = machines.data?.providers.find((p) => p.provider_id === env.provider_id)
          const name = provider?.display_name || env.environment_id
          return (
            <div key={env.environment_id} className="flex items-center">
              <OpenResource
                className={row + " flex-1"}
                target={{ kind: "machine", environment: env.environment_id, directory: true, path: "." }}
              >
                <Monitor size={16} />
                <span className="min-w-0 truncate">{name}</span>
                <span className="ml-auto text-xs text-muted-foreground">
                  {t("workbench.machineStatus", { status: env.status })}
                </span>
              </OpenResource>
              {dock && currentConversationId && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={starting}
                  aria-label={t("sessionPanel.terminal") + " · " + name}
                  onClick={() => void startTerminal(env.environment_id)}
                >
                  <Terminal />
                </Button>
              )}
            </div>
          )
        })}
      </DataState>
      {failure && <p role="alert">{failure}</p>}
      <Link className={row} to="/team-spaces">
        {t("interaction.manageSpaces")}
      </Link>
      <Link className={row} to="/team-spaces/new">
        {t("shell.breadcrumbs.createSpace")}
      </Link>
    </div>
  )
}

type Machine = Extract<FileTarget, { kind: "machine" }>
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
  useLayoutEffect(() => {
    setHeaderContent({ leading: <PathLabel path={target.path} /> })
    return () => setHeaderContent(null)
  }, [setHeaderContent, target.path])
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
    <section className={target.directory ? "space-y-2 p-2" : "min-w-0"}>
      {error && (
        <div role="alert" className="p-3">
          {error}{" "}
          <Button
            variant="link"
            onClick={() => setRequest({ operation: request.operation, handle: request.handle })}
          >
            {t("common.retry")}
          </Button>
        </div>
      )}
      {!page && !error && <p role="status" className="p-3">{t("common.loading")}</p>}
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
            <p className="text-sm text-muted-foreground">{t("interaction.emptyDirectory")}</p>
          )}
          {page.entries.map((entry) => (
            <OpenResource
              key={entry.path}
              className={row}
              target={{ ...target, directory: entry.is_dir, path: entry.path }}
            >
              {entry.is_dir ? <Folder size={16} /> : <File size={16} />}
              {entry.name}
            </OpenResource>
          ))}
          {page.next_cursor && (
            <Button
              variant="ghost"
              onClick={() =>
                setRequest({
                  operation: {
                    operation: "list_dir",
                    path: target.path,
                    limit: 100,
                    cursor: page.next_cursor,
                  },
                })
              }
            >
              {t("common.loadMore")}
            </Button>
          )}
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
