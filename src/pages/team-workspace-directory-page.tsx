import { OpenResource } from "@/app/dsh/resource-actions"
import * as React from "react"
import { Link, useSearchParams } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { AppPage, DataState } from "@/components/app"
import { Button } from "@/components/ui/button"
import { useAuthSession } from "@/features/auth/app-session"
import { listWorkspaceDirectoryEntries } from "@/features/workspace/api/workspace-lifecycle"
import { useApiResource } from "@/lib/app/use-api-resource"

export default function TeamWorkspaceDirectoryPage() {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const [params] = useSearchParams()
  const status = params.get("status") === "archived" ? "archived" : "active"
  const resource = useApiResource({
    enabled: Boolean(accessToken), cacheKey: ["workspace-directory", currentSessionId, status], staleTime: 0,
    load: React.useCallback(() => listWorkspaceDirectoryEntries(accessToken!, status), [accessToken, status]),
  })
  return <AppPage title={t("shell.breadcrumbs.teamSpaces")} actions={<Button asChild className="max-md:h-11"><Link to="/team-spaces/new">{t("shell.breadcrumbs.createSpace")}</Link></Button>}>
    <nav aria-label={t("interaction.spaceFilter")} className="flex gap-2">
      {(["active", "archived"] as const).map(value => <Button key={value} variant={status === value ? "secondary" : "ghost"} asChild className="max-md:h-11"><Link aria-current={status === value ? "page" : undefined} to={value === "active" ? "/team-spaces" : "/team-spaces?status=archived"}>{t(value === "active" ? "interaction.activeSpaces" : "workspaceLifecycle.archived")}</Link></Button>)}
    </nav>
    {resource.error && resource.data && <p role="alert" className="text-sm text-destructive">{resource.error.message}</p>}
    <DataState state={resource.state} error={resource.error} onRetry={resource.reload} empty={resource.data?.entries.length === 0} emptyTitle={t(status === "archived" ? "workspaceLifecycle.empty" : "sidebar.sections.emptyTeam")}>
      <ul className="divide-y rounded-xl border">{resource.data?.entries.map(({workspace, role}) => <li key={workspace.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-1">
        <OpenResource target={{ kind: "workspace", workspace: workspace.id, path: "" }}
          className="min-h-9 min-w-0 rounded text-start text-sm leading-5 font-medium wrap-anywhere hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:min-h-11">
          {workspace.name}
        </OpenResource>
        <span className="text-xs text-muted-foreground">{t(`team.role.${role}`)}</span>
        {workspace.status === "suspended" && <p className="col-span-2 pb-2 text-[13px] leading-[18px] text-muted-foreground">{t("interaction.suspendedSpace")}</p>}
      </li>)}</ul>
    </DataState>
  </AppPage>
}
