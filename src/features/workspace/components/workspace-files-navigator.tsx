import { DockActions } from "@/app/dsh/resource-actions"
import { useAppHeader } from "@/app/shell/app-header-context"
import { useWorkspaceLifecycle } from "../hooks/use-workspace-lifecycle"
import { useActionScope } from "@/lib/app/use-action-scope"
import { referenceMarkdown } from "@/lib/workspace-file-reference"
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem } from "@/components/ui/context-menu"

import * as React from "react"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useWorkspaceAccess } from "@/features/workspace/hooks/use-workspace-access"
import { Link, useLocation } from "react-router-dom"
import { useTranslation } from "react-i18next"
import {
  useAuthSession,
} from "@/features/auth/app-session"
import type { BreadcrumbEntry } from "@/routes/navigation"
import {
  createWorkspaceFile,
  createWorkspaceFolder,
  deleteWorkspaceObject,
  getWorkspaceObjectContent,
  renameMoveWorkspaceObject,
  type Workspace,
  type WorkspaceObject,
} from "@/features/workspace/api/workspace-api"
import { statWorkspacePath } from "@/features/workspace/api/workspace-api"
import { listWorkspaceDirectoryDeduped } from "@/features/workspace/api/workspace-resource-api"
import { downloadWorkspaceFile } from "@/features/workspace/api/workspace-download"
import { workspaceFileCapabilities } from "@/features/workspace/model/file-capabilities"
import { downloadBlob, downloadTextFile } from "@/features/workspace/model/download"
import {
  buildWorkspaceEntries,
  getCopyName,
  getUniqueName,
  getWorkspaceType,
  type SidebarEntry,
  type WorkspaceTreeMap,
} from "@/features/workspace/model/workspace-tree"
import {
  dispatchWorkspaceObjectsChanged,
  WORKSPACE_OBJECTS_CHANGED_EVENT,
  type WorkspaceObjectsChangedEvent,
} from "@/lib/workspace-events"
import { normalizeAppError } from "@/lib/app/api-errors"
import { confirm } from "@/lib/app/confirm"
import { notify } from "@/lib/app/notifications"
import {
  CopyIcon,
  DownloadIcon,
  FilePlusIcon,
  FolderInputIcon,
  FolderPlusIcon,
  LinkIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react"
import { FileBrowserMessage, FileEntryIcon, FileRefreshButton } from "./file-browser-ui"
import styles from "./file-browser.module.css"

type WorkspaceObjectAction =
  | "open-folder"
  | "copy-reference"
  | "new-file"
  | "new-folder"
  | "duplicate"
  | "rename"
  | "move"
  | "export"
  | "delete"

function WorkspaceObjectMenu({
  item,
  onAction,
}: {
  item: SidebarEntry
  onAction: (action: WorkspaceObjectAction, item: SidebarEntry) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const { access } = useWorkspaceAccess(item.workspaceId, open)
  const canWrite = access?.can_write === true

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={styles.toolbarButton + " " + styles.rowTool}
          aria-label={t("sidebar.actions.itemActions", { name: item.title })}
        >
          <MoreHorizontalIcon size={16} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {item.object?.kind === "folder" && <DropdownMenuItem onClick={() => onAction("open-folder", item)}>{t("workspace.actions.openFolder")}</DropdownMenuItem>}
        {item.object?.kind === "file" && <DropdownMenuItem disabled={!item.object.current_version_id} onClick={() => onAction("copy-reference", item)}>
          <LinkIcon /><span>{t("fileReferences.copy")}</span>
        </DropdownMenuItem>}
        <DropdownMenuSeparator />
        {canWrite && item.kind === "folder" ? (
          <>
            <DropdownMenuItem onClick={() => onAction("new-file", item)}>
              <FilePlusIcon />
              <span>{t("sidebar.actions.newFile")}</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onAction("new-folder", item)}>
              <FolderPlusIcon />
              <span>{t("sidebar.actions.newFolder")}</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}
        {canWrite && !item.isWorkspaceRoot && item.object && workspaceFileCapabilities(item.object).duplicate ? (
          <DropdownMenuItem onClick={() => onAction("duplicate", item)}>
            <CopyIcon />
            <span>{t("sidebar.actions.duplicate")}</span>
          </DropdownMenuItem>
        ) : null}
        {canWrite && !item.isWorkspaceRoot ? (
          <DropdownMenuItem onClick={() => onAction("rename", item)}>
            <PencilIcon />
            <span>{t("sidebar.actions.rename")}</span>
          </DropdownMenuItem>
        ) : null}
        {canWrite && !item.isWorkspaceRoot ? (
          <DropdownMenuItem onClick={() => onAction("move", item)}>
            <FolderInputIcon />
            <span>{t("sidebar.actions.move")}</span>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onClick={() => onAction("export", item)}>
          <DownloadIcon />
          <span>{t("sidebar.actions.export")}</span>
        </DropdownMenuItem>
        {canWrite && !item.isWorkspaceRoot ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onClick={() => onAction("delete", item)}
            >
              <Trash2Icon />
              <span>{t("sidebar.actions.delete")}</span>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function TeamWorkspaceMenu({ workspace }: { workspace: Workspace }) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const { run, pending } = useWorkspaceLifecycle()
  const resource = useWorkspaceAccess(workspace.id, open)
  const access = resource.access
  const lastOwner = access?.last_owner
  const membersPath = `/team-spaces/${workspace.id}/members`

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button type="button" className={styles.toolbarButton}
          aria-label={t("sidebar.actions.itemActions", { name: workspace.name })}>
          <MoreHorizontalIcon size={16} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {access?.can_manage_members && <DropdownMenuItem asChild>
          <Link to={membersPath}><UserPlusIcon />{t("sidebar.actions.inviteMembers")}</Link>
        </DropdownMenuItem>}
        <DropdownMenuItem asChild>
          <Link to={membersPath}><UsersIcon />{t("sidebar.actions.manageMembers")}</Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {resource.error && <DropdownMenuItem onSelect={event => { event.preventDefault(); void resource.reload() }}>{t("common.retry")}</DropdownMenuItem>}
        {access?.can_archive && <DropdownMenuItem disabled={pending} onClick={() => void run(workspace.id, workspace.name, "archive")}><Trash2Icon /><span>{t("workspaceLifecycle.archive")}</span></DropdownMenuItem>}
        <DropdownMenuItem disabled={pending || !access?.can_leave} title={lastOwner ? t("workspaceLifecycle.lastOwner") : undefined} onClick={() => void run(workspace.id, workspace.name, "leave")}><span>{lastOwner ? t("workspaceLifecycle.transferFirst") : t("workspaceLifecycle.leave")}</span></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function WorkspaceTreeRow({
  item,
  selectedEntryId,
  onSelectEntry,
  onOpenEntry,
  onAction,
}: {
  item: SidebarEntry
  selectedEntryId: string
  onSelectEntry: (entryId: string) => void
  onOpenEntry: (item: SidebarEntry) => void
  onAction: (action: WorkspaceObjectAction, item: SidebarEntry) => void
}) {
  const { t } = useTranslation()
  const directory = item.kind === "folder"

  return (
    <ContextMenu><ContextMenuTrigger asChild disabled={item.object?.kind !== "file"}>
    <li className={styles.row} data-selected={selectedEntryId === item.id || undefined}>
      <button
        type="button"
        aria-expanded={directory ? item.expanded : undefined}
        title={item.more ? undefined : item.title}
        className={styles.action + " " + styles.treeAction}
        style={{ "--file-depth": item.depth ?? 0 } as React.CSSProperties}
        onClick={() => {
          onSelectEntry(item.id)
          onOpenEntry(item)
        }}
      >
        {!item.more && <FileEntryIcon name={item.title} directory={directory} expanded={item.expanded} />}
        <span className={styles.name}>{item.more ? t("common.loadMore") : item.title}</span>
      </button>
      {item.workspaceId && !item.more && <WorkspaceObjectMenu item={item} onAction={onAction} />}
    </li></ContextMenuTrigger>
    {item.object?.kind === "file" && <ContextMenuContent>
      <ContextMenuItem disabled={!item.object.current_version_id} onSelect={() => onAction("copy-reference", item)}>{t("fileReferences.copy")}</ContextMenuItem>
    </ContextMenuContent>}
    </ContextMenu>
  )
}

export function WorkspaceFilesNavigator({ workspace, canWrite, breadcrumbs, notice }: {
  workspace: Workspace
  canWrite: boolean
  breadcrumbs: BreadcrumbEntry[]
  notice?: React.ReactNode
}) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId, currentUser } = useAuthSession()
  const { setHeaderContent } = useAppHeader()
  // The route's authorized access result also covers archived/deep-linked roots
  // absent from the active-workspace navigation snapshot.
  const workspaces = React.useMemo(() => [workspace], [workspace])
  const location = useLocation()
  const openResource = React.useContext(DockActions)?.openResource
  const captureActionScope = useActionScope(`${currentSessionId}:${location.key}`)
  const [selectedEntryId, setSelectedEntryId] = React.useState("")
  const [workspaceTrees, setWorkspaceTrees] = React.useState<WorkspaceTreeMap>({})
  const [directoryPages, setDirectoryPages] = React.useState<Record<string, Record<string, string | null>>>({})
  const directoryGeneration = React.useRef(0)
  const directoryScope = `${currentSessionId}:${currentUser?.id ?? ""}:${workspaces.map(w => w.id).join(",")}`
  const directoryScopeRef = React.useRef(directoryScope)
  directoryScopeRef.current = directoryScope

  const [collapsedEntryIds, setCollapsedEntryIds] = React.useState<Set<string>>(
    () => new Set()
  )
  const [isTreeLoading, setIsTreeLoading] = React.useState(true)
  const [treeError, setTreeError] = React.useState<string | null>(null)
  const reportActionError = React.useCallback(
    (caught: unknown, fallbackMessage: string, title: string) => {
      const appError = normalizeAppError(caught, { fallbackMessage })
      notify.error({
        title,
        description: appError.message,
      })
      return appError.message
    },
    []
  )

  const refreshWorkspaceTrees = React.useCallback(
    async (options?: { workspaceIds?: string[]; showLoading?: boolean; expandedFolders?: ReadonlySet<string> }) => {
      const isCurrent = captureActionScope()
      if (!isCurrent()) return
      if (!accessToken || !workspaces.length) {
        setWorkspaceTrees({})
        setTreeError(null)
        setIsTreeLoading(false)
        return
      }

      const workspaceIds = options?.workspaceIds
      const targetWorkspaces = workspaceIds
        ? workspaces.filter((workspace) => workspaceIds.includes(workspace.id))
        : workspaces

      if (!targetWorkspaces.length) {
        return
      }

      if (options?.showLoading !== false) {
        setIsTreeLoading(true)
      }
      setTreeError(null)

      const generation = ++directoryGeneration.current
      const scope = directoryScopeRef.current
      const ownsRead = () => isCurrent() && generation === directoryGeneration.current && scope === directoryScopeRef.current
      const results = await Promise.allSettled(
        targetWorkspaces.map(async (workspace) => {
          const objects: WorkspaceObject[] = []
          const pages: Record<string, string | null> = Object.create(null)
          const collapsed: string[] = []
          const directories: { path: string; id?: string }[] = [{ path: "" }]
          const queued = new Set([""])
          let incomplete = false
          // Read each open branch from the fresh parent listing. Only one
          // directory of this workspace is in flight, including on refresh.
          for (const { path, id } of directories) {
            if (!ownsRead()) break
            try {
              const page = await listWorkspaceDirectoryDeduped(accessToken, workspace.id, path)
              if (!ownsRead()) break
              pages[path] = page.next_cursor
              objects.push(...page.objects)
              for (const object of page.objects) {
                if (object.kind !== "folder") continue
                if (options?.expandedFolders?.has(object.id) && !queued.has(object.path)) {
                  queued.add(object.path)
                  directories.push({ path: object.path, id: object.id })
                } else {
                  collapsed.push(object.id)
                }
              }
            } catch (cause) {
              if (!id) throw cause
              collapsed.push(id)
              incomplete = true
            }
          }
          return { workspaceId: workspace.id, objects, pages, collapsed, incomplete }
        })
      )

      if (!ownsRead()) return
      const nextPages: Record<string, Record<string, string | null>> = {}
      const collapsed = new Set<string>()
      const nextTrees: WorkspaceTreeMap = {}
      let failed = false

      for (const result of results) {
        if (result.status === "fulfilled") {
          const { workspaceId, objects, pages, collapsed: closed, incomplete } = result.value
          nextTrees[workspaceId] = objects
          nextPages[workspaceId] = pages
          closed.forEach(id => collapsed.add(id))
          failed ||= incomplete
        } else {
          failed = true
        }
      }

      setDirectoryPages(current => workspaceIds ? { ...current, ...nextPages } : nextPages)
      setCollapsedEntryIds(current => new Set([...current, ...collapsed]))
      setWorkspaceTrees((current) =>
        workspaceIds ? { ...current, ...nextTrees } : nextTrees
      )
      setTreeError(failed ? t("workspace.sidebarFeedback.treeFailed") : null)
      setIsTreeLoading(false)
    },
    [accessToken, captureActionScope, t, workspaces]
  )

  React.useEffect(() => {
    // Every effect lifetime needs a current observer, including StrictMode's
    // setup/cleanup/setup. The shared API coalesces in-flight reads; generation
    // and action scope, not a loaded-key latch, fence stale observers.
    void refreshWorkspaceTrees()
  }, [directoryScope, refreshWorkspaceTrees])

  React.useEffect(() => {
    const handleWorkspaceObjectsChanged = (event: Event) => {
      const detail = (event as WorkspaceObjectsChangedEvent).detail
      if (!detail?.workspaceId) {
        return
      }

      if (!workspaces.some((workspace) => workspace.id === detail.workspaceId)) {
        return
      }

      void refreshWorkspaceTrees({
        workspaceIds: [detail.workspaceId],
        showLoading: false,
      })
    }

    window.addEventListener(
      WORKSPACE_OBJECTS_CHANGED_EVENT,
      handleWorkspaceObjectsChanged
    )
    return () => {
      window.removeEventListener(
        WORKSPACE_OBJECTS_CHANGED_EVENT,
        handleWorkspaceObjectsChanged
      )
    }
  }, [refreshWorkspaceTrees, workspaces])

  const entries = React.useMemo(() => buildWorkspaceEntries(workspace, workspaceTrees[workspace.id] ?? [], {
    collapsedEntryIds,
    pages: directoryPages[workspace.id],
  }), [collapsedEntryIds, directoryPages, workspace, workspaceTrees])

  const createObject = React.useCallback(
    async ({
      workspace,
      parentId,
      kind,
    }: {
      workspace: Workspace
      parentId?: string | null
      kind: "file" | "folder"
    }) => {
      if (!accessToken) {
        return
      }
      const isCurrent = captureActionScope()
      const name = window.prompt(
        kind === "file"
          ? t("workspace.sidebarFeedback.fileName")
          : t("workspace.sidebarFeedback.folderName")
      )
      const normalizedName = name?.trim()
      if (!normalizedName) {
        return
      }

      try {
        const response =
          kind === "file"
            ? await createWorkspaceFile(accessToken, workspace.id, {
                name: normalizedName,
                parent_id: parentId ?? null,
                content: "",
                mime_type: "text/plain",
              })
            : await createWorkspaceFolder(accessToken, workspace.id, {
                name: normalizedName,
                parent_id: parentId ?? null,
              })

        if (isCurrent()) setSelectedEntryId(response.object.id)
        if (isCurrent() && response.object.kind === "file") {
          openResource?.({ kind: "document", workspace: workspace.id, object: response.object.id })
        }
        void refreshWorkspaceTrees({
          workspaceIds: [workspace.id],
          showLoading: false,
        })
        if (!isCurrent()) return
        notify.success({
          title:
            kind === "file"
              ? t("workspace.sidebarFeedback.fileCreated")
              : t("workspace.sidebarFeedback.folderCreated"),
          description: response.object.name,
        })
      } catch (error) {
        if (!isCurrent()) return
        reportActionError(
          error,
          t("workspace.sidebarFeedback.createFailed"),
          t("workspace.sidebarFeedback.createFailedTitle")
        )
      }
    },
    [accessToken, captureActionScope, openResource, refreshWorkspaceTrees, reportActionError, t]
  )

  const duplicateObject = React.useCallback(
    async (item: SidebarEntry) => {
      if (!accessToken || !item.object || !item.workspaceId) {
        return
      }

      const isCurrent = captureActionScope()
      const source = item.object
      const scope = directoryScopeRef.current
      const objects: WorkspaceObject[] = []
      const parentPath = source.path.split("/").slice(0, -1).join("/")
      let cursor: string | undefined
      do {
        const page = await listWorkspaceDirectoryDeduped(accessToken, item.workspaceId, parentPath, cursor)
        if (!isCurrent() || scope !== directoryScopeRef.current) return
        objects.push(...page.objects)
        cursor = page.next_cursor ?? undefined
      } while (cursor)
      const preferredName = getUniqueName(
        objects,
        source.parent_id,
        getCopyName(source.name)
      )

      // Validate and read the complete bounded text tree before any create.
      // Unsupported binary descendants cannot leave a half-created directory.
      type CopyNode = { object: WorkspaceObject; content?: string; children: CopyNode[] }
      let count = 0, bytes = 0, createdCount = 0
      const readNode = async (object: WorkspaceObject): Promise<CopyNode> => {
        if (!isCurrent() || scope !== directoryScopeRef.current) throw new Error(t("workspace.sidebarFeedback.copyInterrupted"))
        if (++count > 2000) throw new Error(t("workspace.sidebarFeedback.copyBudget"))
        const node: CopyNode = { object, children: [] }
        if (object.kind === "file") {
          if (!workspaceFileCapabilities(object).text) throw new Error(t("workspace.sidebarFeedback.copyUnsupported", { name: object.name }))
          const response = await getWorkspaceObjectContent(accessToken, item.workspaceId!, object.id)
          bytes += new TextEncoder().encode(response.content).byteLength
          if (bytes > 16 * 1024 * 1024) throw new Error(t("workspace.sidebarFeedback.copyBudget"))
          node.content = response.content
        } else {
          let cursor: string | undefined
          const seen = new Set<string>()
          do {
            const page = await listWorkspaceDirectoryDeduped(accessToken, item.workspaceId!, object.path, cursor)
            if (!isCurrent() || scope !== directoryScopeRef.current) throw new Error(t("workspace.sidebarFeedback.copyInterrupted"))
            for (const child of page.objects) node.children.push(await readNode(child))
            cursor = page.next_cursor ?? undefined
            if (cursor && seen.has(cursor)) throw new Error(t("workspace.sidebarFeedback.copyBudget"))
            if (cursor) seen.add(cursor)
          } while (cursor)
        }
        return node
      }
      const snapshot = await readNode(source)
      const createNode = async (node: CopyNode, parentId: string | null, name: string): Promise<string> => {
        if (!isCurrent() || scope !== directoryScopeRef.current) throw new Error(t("workspace.sidebarFeedback.copyInterrupted"))
        const response = node.object.kind === "file"
          ? await createWorkspaceFile(accessToken, item.workspaceId!, { name, parent_id: parentId, content: node.content!, mime_type: node.object.mime_type || "text/plain" })
          : await createWorkspaceFolder(accessToken, item.workspaceId!, { name, parent_id: parentId })
        createdCount += 1
        for (const child of node.children) await createNode(child, response.object.id, child.object.name)
        return response.object.id
      }
      try {
        const id = await createNode(snapshot, source.parent_id ?? null, preferredName)
        if (isCurrent() && scope === directoryScopeRef.current) setSelectedEntryId(id)
      } catch (error) {
        if (createdCount) {
          dispatchWorkspaceObjectsChanged({ workspaceId: item.workspaceId, action: "create_file", source: "user" })
          throw new Error(t("workspace.sidebarFeedback.copyPartial", { count: createdCount, name: preferredName }), { cause: error })
        }
        throw error
      }
    },
    [accessToken, captureActionScope, t]
  )

  const handleObjectAction = React.useCallback(
    async (action: WorkspaceObjectAction, item: SidebarEntry) => {
      if (!accessToken || !item.workspaceId) {
        return
      }

      if (action === "open-folder" && item.object?.kind === "folder") {
        openResource?.({ kind: "workspace", workspace: item.workspaceId, path: item.object.path })
        return
      }
      const workspace = workspaces.find((candidate) => candidate.id === item.workspaceId)
      if (!workspace) {
        return
      }
      const isCurrent = captureActionScope()

      try {
        if (action === "copy-reference") {
          if (!item.object?.current_version_id || !navigator.clipboard) throw new Error(t("fileReferences.copyFailed"))
          const text = referenceMarkdown({ workspaceId: workspace.id, objectId: item.object.id, versionId: item.object.current_version_id, label: `${workspace.name}/${item.object.path}` })
          await navigator.clipboard.writeText(text)
          if (!isCurrent()) return
          notify.success({ title: t("fileReferences.copied") })
          return
        }
        if (action === "new-file" || action === "new-folder") {
          await createObject({
            workspace,
            parentId: item.object?.kind === "folder" ? item.object.id : null,
            kind: action === "new-file" ? "file" : "folder",
          })
          return
        }

        if (action === "export") {
          if (!item.object || item.isWorkspaceRoot) {
            const objects = workspaceTrees[item.workspaceId] ?? []
            downloadTextFile(
              `${workspace.name}.json`,
              JSON.stringify({ workspace, objects }, null, 2),
              "application/json"
            )
            notify.info({ title: t("workspace.sidebarFeedback.workspaceExported") })
            return
          }

          if (item.object.kind === "file") {
            const blob = await downloadWorkspaceFile(accessToken, item.workspaceId, item.object.id)
            if (!isCurrent()) return
            downloadBlob(item.object.name, blob)
            notify.info({ title: t("workspace.sidebarFeedback.fileExported") })
            return
          }

          const prefix = `${item.object.path}/`
          const objects = (workspaceTrees[item.workspaceId] ?? []).filter(
            (object) => object.id === item.object?.id || object.path.startsWith(prefix)
          )
          downloadTextFile(
            `${item.object.name}.json`,
            JSON.stringify({ folder: item.object, objects }, null, 2),
            "application/json"
          )
          notify.info({ title: t("workspace.sidebarFeedback.folderExported") })
          return
        }

        if (!item.object) {
          return
        }

        if (action === "duplicate") {
          await duplicateObject(item)
          if (!isCurrent()) return
          await refreshWorkspaceTrees({
            workspaceIds: [item.workspaceId],
            showLoading: false,
          })
          if (!isCurrent()) return
          notify.success({ title: t("workspace.sidebarFeedback.copyCreated") })
          return
        }

        if (action === "rename") {
          const name = window.prompt(
            t("workspace.sidebarFeedback.renamePrompt"),
            item.object.name
          )
          const normalizedName = name?.trim()
          if (!normalizedName || normalizedName === item.object.name) {
            return
          }

          const response = await renameMoveWorkspaceObject(
            accessToken,
            item.workspaceId,
            item.object.id,
            { name: normalizedName }
          )
          if (isCurrent()) setSelectedEntryId(response.object.id)
          await refreshWorkspaceTrees({
            workspaceIds: [item.workspaceId],
            showLoading: false,
          })
          if (!isCurrent()) return
          notify.success({
            title: t("workspace.sidebarFeedback.renamed"),
            description: response.object.name,
          })
          return
        }

        if (action === "move") {
          const targetPath = window.prompt(
            t("workspace.sidebarFeedback.movePrompt"),
            ""
          )
          if (targetPath === null) {
            return
          }

          const normalizedPath = targetPath.trim().replace(/^\/+|\/+$/g, "")
          const targetFolder = normalizedPath
            ? (await statWorkspacePath(accessToken, item.workspaceId, normalizedPath)).object : null
          if (!isCurrent()) return
          if (normalizedPath && targetFolder?.kind !== "folder") {
            notify.error({
              title: t("workspace.sidebarFeedback.moveFailed"),
              description: t("workspace.sidebarFeedback.folderNotFound"),
            })
            return
          }

          const response = await renameMoveWorkspaceObject(
            accessToken,
            item.workspaceId,
            item.object.id,
            { parent_id: targetFolder?.id ?? null }
          )
          if (isCurrent()) setSelectedEntryId(response.object.id)
          await refreshWorkspaceTrees({
            workspaceIds: [item.workspaceId],
            showLoading: false,
          })
          if (!isCurrent()) return
          notify.success({
            title: t("workspace.sidebarFeedback.moved"),
            description: response.object.path,
          })
          return
        }

        if (action === "delete") {
          const confirmed = await confirm({
            title: t("workspace.sidebarFeedback.deleteTitle", {
              name: item.object.name,
            }),
            description: t("workspace.sidebarFeedback.deleteDescription"),
            confirmLabel: t("workspace.feedback.delete"),
            variant: "destructive",
          })
          if (!confirmed || !isCurrent()) {
            return
          }

          await deleteWorkspaceObject(accessToken, item.workspaceId, item.object.id)
          dispatchWorkspaceObjectsChanged({
            workspaceId: item.workspaceId,
            objectId: item.object.id,
            path: item.object.path,
            action: "delete",
            source: "user",
          })
          if (!isCurrent()) return
          notify.success({ title: t("workspace.sidebarFeedback.deleted") })
        }
      } catch (error) {
        if (!isCurrent()) return
        reportActionError(
          error,
          t("workspace.sidebarFeedback.actionFailed"),
          t("workspace.sidebarFeedback.actionFailedTitle")
        )
      }
    },
    [
      accessToken,
      captureActionScope,
      openResource,
      createObject,
      duplicateObject,
      refreshWorkspaceTrees,
      reportActionError,
      t,
      workspaceTrees,
      workspaces,
    ]
  )

  const loadDirectory = React.useCallback(async (workspaceId: string, path: string, parentId: string | null, cursor?: string) => {
    if (!accessToken) return
    const isCurrent = captureActionScope()
    const scope = directoryScopeRef.current
    const generation = directoryGeneration.current
    try {
      const page = await listWorkspaceDirectoryDeduped(accessToken, workspaceId, path, cursor)
      if (!isCurrent() || scope !== directoryScopeRef.current || generation !== directoryGeneration.current) return
      setWorkspaceTrees(current => {
        const retained = (current[workspaceId] ?? []).filter(object => cursor || object.parent_id !== parentId)
        const objects = new Map(retained.map(object => [object.id, object]))
        page.objects.forEach(object => objects.set(object.id, object))
        return { ...current, [workspaceId]: [...objects.values()] }
      })
      setDirectoryPages(current => ({ ...current, [workspaceId]: { ...current[workspaceId], [path]: page.next_cursor } }))
      setCollapsedEntryIds(current => new Set([...current, ...page.objects.filter(o => o.kind === "folder").map(o => o.id)]))
    } catch (error) {
      if (isCurrent() && scope === directoryScopeRef.current && generation === directoryGeneration.current) reportActionError(error, t("workspace.sidebarFeedback.treeFailed"), t("workspace.sidebarFeedback.treeFailed"))
    }
  }, [accessToken, captureActionScope, reportActionError, t])

  const openEntry = React.useCallback(
    (item: SidebarEntry) => {
      if (item.more && item.workspaceId) {
        const parentId = workspaceTrees[item.workspaceId]?.find(o => o.path === item.more?.path)?.id ?? null
        void loadDirectory(item.workspaceId, item.more.path, parentId, item.more.cursor)
        return
      }
      if (item.kind === "folder") {
        if (collapsedEntryIds.has(item.id) && item.workspaceId) {
          void loadDirectory(item.workspaceId, item.object?.path ?? "", item.object?.id ?? null)
        }
        setCollapsedEntryIds((current) => {
          const next = new Set(current)
          if (next.has(item.id)) {
            next.delete(item.id)
          } else {
            next.add(item.id)
          }
          return next
        })
        return
      }

      if (item.object?.kind === "file" && item.workspaceId) {
        openResource?.({ kind: "document", workspace: item.workspaceId, object: item.object.id })
      }
    },
    [openResource, collapsedEntryIds, loadDirectory, workspaceTrees]
  )

  const refreshOpenTree = React.useCallback(() => {
    const expandedFolders = new Set(entries.filter(item => item.kind === "folder" && item.expanded).map(item => item.id))
    void refreshWorkspaceTrees({ expandedFolders })
  }, [entries, refreshWorkspaceTrees])

  React.useLayoutEffect(() => {
    const createLabel = t("sidebar.sections.createInside", { section: workspace.name })
    setHeaderContent({
      breadcrumbs,
      trailing: <div className="flex items-center gap-1">
        <FileRefreshButton onRefresh={refreshOpenTree} disabled={isTreeLoading} />
        {canWrite && <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={styles.toolbarButton} aria-label={createLabel} title={createLabel}>
              <PlusIcon size={16} aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => void createObject({ workspace, kind: "file" })}>
              <FilePlusIcon />{t("sidebar.actions.newFile")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void createObject({ workspace, kind: "folder" })}>
              <FolderPlusIcon />{t("sidebar.actions.newFolder")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>}
        {getWorkspaceType(workspace) === "team" && <TeamWorkspaceMenu workspace={workspace} />}
      </div>,
    })
    return () => setHeaderContent(null)
  }, [breadcrumbs, canWrite, createObject, isTreeLoading, refreshOpenTree, setHeaderContent, t, workspace])

  return <div data-slot="workspace-files-navigation" className={styles.browser}>
    {notice}
    {isTreeLoading && <FileBrowserMessage>{t("common.loading")}</FileBrowserMessage>}
    {treeError && <FileBrowserMessage error onRetry={refreshOpenTree}>{treeError}</FileBrowserMessage>}
    {!isTreeLoading && !treeError && entries.length === 0 && <FileBrowserMessage>{t("interaction.emptyDirectory")}</FileBrowserMessage>}
    <ul className={styles.list} aria-busy={isTreeLoading}>
      {entries.map(item => <WorkspaceTreeRow
        key={item.id}
        item={item}
        selectedEntryId={selectedEntryId}
        onSelectEntry={setSelectedEntryId}
        onOpenEntry={openEntry}
        onAction={handleObjectAction}
      />)}
    </ul>
  </div>
}
