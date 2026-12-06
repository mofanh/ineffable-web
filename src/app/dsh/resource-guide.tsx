import { useCallback, useContext, useState } from "react"
import { Link } from "react-router-dom"
import { ChevronDownIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useAuthSession, useWorkspaceSession } from "@/features/auth/app-session"
import { useWorkbenchTerminal } from "@/features/workspace/hooks/use-workbench-terminal"
import { listSandboxWorkspaceEnvironments } from "@/lib/api/api-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"
import { CompassGlyph, GuideArtworkFiles, GuideMoreIcon, PluginArtworkTerminal, ShortcutKeys } from "./document-primitives.js"
import { DockActions } from "./resource-actions"
import { sidebarShortcut } from "./sidebar-shortcuts.js"
import guide from "@deepseek-ai/dsh-client-ui-sidebar-right/src/client/tabs/guide/GuideBody.module.css"

export function ResourceGuide({ tabId }: { tabId: string }) {
  const { t } = useTranslation()
  const dock = useContext(DockActions)
  const filesShortcut = sidebarShortcut("workspace.files")
  return <div className={guide.guide + " h-full min-h-0"} data-sidebar-right-guide>
    <span className={guide.hero} aria-hidden="true"><CompassGlyph size={56} /></span>
    <button className={guide.entry} type="button" data-sidebar-right-guide-entry="files"
      aria-keyshortcuts={filesShortcut.aria} onClick={() => dock?.openResource({ kind: "locations" }, { replaceTab: tabId, focus: true })}>
      <span className={guide.entryIcon} aria-hidden="true"><GuideArtworkFiles size={26} /></span>
      <span className={guide.entryText}>
        <span className={guide.entryTitle}>{t("resourceGuide.files")}</span>
        <span className={guide.entryDescription}>{t("resourceGuide.filesDescription")}</span>
      </span>
      <ShortcutKeys keys={filesShortcut.keys} />
    </button>
    <TerminalEntry tabId={tabId} />
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className={guide.entry} type="button">
          <span className={guide.entryIcon} aria-hidden="true"><GuideMoreIcon /></span>
          <span className={guide.entryText}><span className={guide.entryTitle}>{t("resourceGuide.more")}</span></span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6}>
        <DropdownMenuItem asChild><Link to="/plugins">{t("resourceGuide.browsePlugins")}</Link></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
}

function TerminalEntry({ tabId }: { tabId: string }) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const { workspaces } = useWorkspaceSession()
  const terminal = useWorkbenchTerminal(tabId)
  const [open, setOpen] = useState(false)
  const machines = useApiResource({
    enabled: open && terminal.available,
    cacheKey: ["chat-sandbox-environments", currentSessionId, accessToken],
    load: useCallback(() => listSandboxWorkspaceEnvironments(accessToken, null), [accessToken]),
  })
  const providers = new Map(machines.data?.providers.map(provider => [provider.provider_id, provider]))
  const available = machines.data?.environments.filter(environment => (
    isWorkspaceResourceId(environment.environment_id)
    && providers.get(environment.provider_id)?.status === "online"
    && ["bound", "ready", "busy"].includes(environment.status)
  )).map(environment => ({
    environment,
    name: providers.get(environment.provider_id)?.display_name || environment.environment_id,
  })) ?? []
  const nameCounts = new Map<string, number>()
  for (const { name } of available) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1)
  return <>
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button type="button" className={guide.entry + " disabled:cursor-not-allowed disabled:opacity-65"}
          data-sidebar-right-guide-entry="terminal" aria-label={t("resourceGuide.terminal")}
          disabled={!terminal.available || terminal.starting}>
          <span className={guide.entryIcon} aria-hidden="true"><PluginArtworkTerminal size={26} /></span>
          <span className={guide.entryText}>
            <span className="flex min-w-0 items-center gap-1.5">
              <span className={guide.entryTitle}>{t("resourceGuide.terminal")}</span>
              <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </span>
            <span className={guide.entryDescription}>
              {t(!terminal.available ? "resourceGuide.terminalNeedsConversation"
                : terminal.starting ? "terminalView.creating" : "resourceGuide.terminalDescription")}
            </span>
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6}>
        {available.map(({ environment, name }) => {
          const duplicate = (nameCounts.get(name) ?? 0) > 1
          const space = duplicate && workspaces.find(workspace => workspace.id === environment.workspace_id)?.name
          return <DropdownMenuItem key={environment.environment_id} title={duplicate ? environment.environment_id : undefined}
            onSelect={() => void terminal.start(environment.environment_id)}>
            <span className="min-w-0 truncate">{name}{space && " · " + space}</span>
            {duplicate && <span className="ml-auto shrink-0 text-xs text-muted-foreground">{environment.environment_id.slice(-8)}</span>}
          </DropdownMenuItem>
        })}
        {machines.error && <>
          <DropdownMenuItem disabled>{machines.error.message}</DropdownMenuItem>
          <DropdownMenuItem onSelect={event => { event.preventDefault(); void machines.reload() }}>{t("common.retry")}</DropdownMenuItem>
        </>}
        {available.length === 0 && !machines.error && <DropdownMenuItem disabled>
          {t(machines.data ? "resourceGuide.noTerminalEnvironment" : "common.loading")}
        </DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
    {terminal.failure && <p className={guide.entryCell + " shrink-0 text-sm text-destructive"} role="alert">{terminal.failure}</p>}
  </>
}
