import * as React from "react"
import { useAppHeader } from "@/app/shell/app-header-context"
import { OpenResource } from "@/app/dsh/resource-actions"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { useAuthSession } from "@/features/auth/app-session"
import { listWorkspaceDirectoryDeduped } from "../api/workspace-resource-api"
import { useApiResource } from "@/lib/app/use-api-resource"
import type { BreadcrumbEntry } from "@/routes/navigation"
import { FileBrowserMessage, FileEntryIcon, FileRefreshButton } from "./file-browser-ui"
import styles from "./file-browser.module.css"

export function WorkspaceDirectory({ workspaceId, notice, directoryParams, breadcrumbs }: {
  workspaceId: string
  notice?: React.ReactNode
  directoryParams: URLSearchParams
  breadcrumbs: BreadcrumbEntry[]
}) {
  const { t } = useTranslation()
  const { accessToken } = useAuthSession()
  const { setHeaderContent } = useAppHeader()
  const path = directoryParams.get("path") ?? "", cursor = directoryParams.get("cursor") ?? undefined
  const { data, state, error, reload, isLoading, isRefreshing } = useApiResource({
    load: React.useCallback(() => listWorkspaceDirectoryDeduped(accessToken!, workspaceId, path, cursor), [accessToken, workspaceId, path, cursor]),
  })
  React.useLayoutEffect(() => {
    setHeaderContent({ breadcrumbs, trailing: <FileRefreshButton onRefresh={reload} disabled={isLoading || isRefreshing} /> })
    return () => setHeaderContent(null)
  }, [breadcrumbs, isLoading, isRefreshing, reload, setHeaderContent])

  if (error?.status === 403 || error?.status === 404) {
    return <div className={styles.browser}><FileBrowserMessage>{t("error.notFound")}</FileBrowserMessage></div>
  }
  return <div className={styles.browser}>
    {data && notice}
    {error && <FileBrowserMessage error onRetry={reload}>{error.message}</FileBrowserMessage>}
    {(state === "idle" || isLoading) && <FileBrowserMessage>{t("common.loading")}</FileBrowserMessage>}
    {data?.objects.length === 0 && <FileBrowserMessage>{t("interaction.emptyDirectory")}</FileBrowserMessage>}
    <ul className={styles.list} aria-busy={isLoading || isRefreshing}>
      {data?.objects.map(file => {
        const directory = file.kind === "folder"
        return <li className={styles.row} key={file.id}>
          <OpenResource
            target={directory
              ? { kind: "workspace", workspace: workspaceId, path: file.path }
              : { kind: "document", workspace: workspaceId, object: file.id }}
            className={styles.action}
            title={file.name}
          >
            <FileEntryIcon name={file.name} directory={directory} />
            <span className={styles.name}>{file.name}</span>
          </OpenResource>
        </li>
      })}
    </ul>
    <div className="flex gap-1">
      {cursor && <Button variant="ghost" size="sm" asChild><OpenResource target={{ kind: "workspace", workspace: workspaceId, path }}>{t("fileReferences.firstPage")}</OpenResource></Button>}
      {data?.next_cursor && <Button variant="ghost" size="sm" asChild><OpenResource target={{ kind: "workspace", workspace: workspaceId, path, cursor: data.next_cursor }}>{t("common.loadMore")}</OpenResource></Button>}
    </div>
  </div>
}
