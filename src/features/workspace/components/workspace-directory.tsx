import * as React from "react"
import { OpenResource } from "@/app/dsh/resource-actions"
import { useTranslation } from "react-i18next"
import { File, Folder } from "lucide-react"
import { DataState, EmptyState } from "@/components/app"
import { Button } from "@/components/ui/button"
import { useAuthSession } from "@/features/auth/app-session"
import { listWorkspaceDirectoryDeduped } from "../api/workspace-resource-api"
import { useApiResource } from "@/lib/app/use-api-resource"

export function WorkspaceDirectory({ workspaceId, notice, directoryParams }: { workspaceId: string; notice?: React.ReactNode; directoryParams: URLSearchParams }) {
  const { t } = useTranslation()
  const { accessToken } = useAuthSession()
  const params = directoryParams
  const path = params.get("path") ?? "", cursor = params.get("cursor") ?? undefined
  const resource = useApiResource({
    load: React.useCallback(() => listWorkspaceDirectoryDeduped(accessToken!, workspaceId, path, cursor), [accessToken, workspaceId, path, cursor]),
  })
  if (resource.error?.status === 403 || resource.error?.status === 404) {
    return <EmptyState title={t("error.notFound")} />
  }
  return <div className="space-y-3">
    {resource.data && notice}
    <DataState state={resource.state} error={resource.error} onRetry={resource.reload} empty={resource.data?.objects.length === 0} emptyTitle={t("interaction.emptyDirectory")}>
      <div className="divide-y rounded-xl border">{resource.data?.objects.map(file => <OpenResource key={file.id} target={file.kind === "folder" ? { kind: "workspace", workspace: workspaceId, path: file.path } : { kind: "document", workspace: workspaceId, object: file.id }} className="flex min-h-11 items-center gap-3 px-4 py-2 text-sm hover:bg-accent">
        {file.kind === "folder" ? <Folder className="size-4 shrink-0" /> : <File className="size-4 shrink-0" />}<span className="min-w-0 break-words">{file.name}</span>
      </OpenResource>)}</div>
      <div className="flex gap-2">{cursor && <Button variant="ghost" asChild><OpenResource target={{ kind: "workspace", workspace: workspaceId, path }}>{t("fileReferences.firstPage")}</OpenResource></Button>}{resource.data?.next_cursor && <Button variant="ghost" asChild><OpenResource target={{ kind: "workspace", workspace: workspaceId, path, cursor: resource.data.next_cursor }}>{t("common.loadMore")}</OpenResource></Button>}</div>
    </DataState>
  </div>
}
