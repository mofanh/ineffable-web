import { useCallback, useContext, useSyncExternalStore, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"
import { ConversationReturnContext, createChatSelection } from "@/app/dsh/frame-seats"
import { useConversationSession } from "@/features/auth/app-session"
import { listConversationCapabilityCatalog } from "@/lib/api/api-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { conversationPath } from "@/routes/conversation-path"
import type { DelegationPluginInstallation, DelegationPluginTarget } from "./delegation-plugin-api"
import type { WorkbenchManifest } from "./workbench-plugin-api"

export type PluginFilter = (kind: "builtin" | "source" | "installed" | "available", ...terms: string[]) => boolean

export function PluginFacts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="mb-3 grid min-w-0 gap-2 text-sm">
    {rows.map(([name, value]) => <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5" key={name}>
      <dt className="w-28 shrink-0 text-xs text-muted-foreground">{name}</dt>
      <dd className="min-w-0 flex-1 basis-40 wrap-anywhere">{value}</dd>
    </div>)}
  </dl>
}

export function WorkbenchFacts({ manifest }: { manifest: WorkbenchManifest }) {
  const { t } = useTranslation()
  return <PluginFacts rows={[
    [t("pluginHub.identity"), manifest.id],
    [t("pluginHub.origin"), t(manifest.id.startsWith("ineffable.") ? "pluginHub.bundled" : "pluginHub.localManifest")],
    [t("pluginHub.views"), manifest.views.map(view => <div key={view.id}>
      {manifest.id.startsWith("ineffable.") ? t(`pluginHub.${view.source}`) : <>{view.name} · {t(`pluginHub.${view.source}`)}</>}
    </div>)],
    [t("pluginHub.access"), t("pluginHub.readOnly")],
  ]} />
}

const emptySelection = createChatSelection()

type MachineProps = {
  plugin: DelegationPluginInstallation
  target?: DelegationPluginTarget
  token: string
  session: string
}

function ConversationAvailability({ plugin, target, token, session }: MachineProps) {
  const { t } = useTranslation()
  const { currentConversationId } = useConversationSession()
  const store = useContext(ConversationReturnContext)?.selection ?? emptySelection
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot)
  const selection = snapshot?.session === session && snapshot.conversation === currentConversationId ? snapshot : null
  const environment = selection?.environment ?? null
  const model = selection?.model ?? null
  const reason = !selection ? "pluginHub.waiting"
    : selection.readOnly ? "pluginHub.readOnlyDraft"
    : !environment ? "pluginHub.chooseEnvironment"
    : !target?.environment_id || target.environment_id !== environment ? "pluginHub.differentEnvironment"
    : !target.supported ? "delegationPlugins.unsupported"
    : !target.online ? "delegationPlugins.offline"
    : plugin.state !== "installed" ? `delegationPlugins.state.${plugin.state}` as const
    : !plugin.enabled ? "delegationPlugins.disabled"
    : !plugin.installed_on_sandbox ? "delegationPlugins.state.missing" : null
  const catalog = useApiResource({
    enabled: !reason,
    cacheKey: ["plugin-chat-catalog", session, currentConversationId, selection?.draft, environment, model, plugin.revision],
    staleTime: 0,
    load: useCallback(() => listConversationCapabilityCatalog(token, currentConversationId, environment, null, model),
      [token, currentConversationId, environment, model]),
  })
  const listed = catalog.data?.items.some(item =>
    item.key.provider_id === "delegation-plugin/" + plugin.plugin_id && item.key.capability_id === plugin.manifest_json.tool_name)
  return <div className="space-y-1" data-plugin-availability="">
    <div>{selection?.label && <span className="text-muted-foreground">{selection.label} · </span>}
      {reason ? t(reason) : catalog.error ? t("delegationPlugins.checkFailed")
        : !catalog.data || catalog.isRefreshing ? t("chat.composer.capabilityLoading")
        : t(listed ? "delegationPlugins.listed" : "delegationPlugins.absent")}
    </div>
    <div className="flex flex-wrap gap-x-4 text-xs text-primary">
      <Link className="hover:underline" to={conversationPath(currentConversationId)} state={{ showCompactChat: true }}>
        {t("pluginHub.openChat")}
      </Link>
      {!reason && <button type="button" disabled={catalog.isLoading || catalog.isRefreshing}
        onClick={() => void catalog.reload()} className="hover:underline">{t("pluginHub.checkAgain")}</button>}
    </div>
  </div>
}

export function MachineFacts(props: MachineProps) {
  const { t } = useTranslation()
  const { plugin, target } = props
  const machine = !target?.supported ? t("delegationPlugins.unsupported") : !target.online ? t("delegationPlugins.offline")
    : plugin.state !== "installed" ? t(`delegationPlugins.state.${plugin.state}`)
    : t(plugin.installed_on_sandbox ? "pluginHub.confirmed" : "delegationPlugins.state.missing")
  return <>
    <p className="mb-3 text-sm wrap-anywhere text-muted-foreground">{plugin.manifest_json.description}</p>
    <PluginFacts rows={[
      [t("pluginHub.identity"), plugin.plugin_id + " · " + plugin.manifest_json.tool_name],
      [t("pluginHub.origin"), plugin.release_url],
      [t("pluginHub.machine"), machine],
      [t("pluginHub.account"), t(plugin.enabled ? "delegationPlugins.state.enabled" : "delegationPlugins.state.disabled")],
      [t("pluginHub.currentChat"), <ConversationAvailability {...props} />],
    ]} />
  </>
}
