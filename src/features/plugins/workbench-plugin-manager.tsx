import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Cloud, FolderOpen } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { useAuthSession } from "@/features/auth/app-session"
import { normalizeAppError } from "@/lib/app/api-errors"
import { requestApiJson } from "@/lib/api/base-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { useActionScope } from "@/lib/app/use-action-scope"
import { notify } from "@/lib/app/notifications"
import { refreshWorkbenchPluginCatalog, workbenchPluginsPath, type useWorkbenchPluginCatalog } from "./workbench-plugin-api"
import { PluginFacts } from "./plugin-details"
import type { PluginEntry } from "./plugin-catalog-row"

export function useWorkbenchPlugins(catalog: ReturnType<typeof useWorkbenchPluginCatalog>, selected: string | null) {
  const { accessToken, currentSessionId } = useAuthSession()
  const { t } = useTranslation()
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const scope = useActionScope(selected ?? "")

  async function change(path: string, body: unknown) {
    if (!currentSessionId || lock.current) return
    const owns = captureAuthSession(accessToken, currentSessionId)
    const active = scope()
    lock.current = true
    setBusy(true)
    try {
      await requestApiJson(workbenchPluginsPath + "/" + path, {
        method: "PUT", body, accessToken, expectedSessionId: currentSessionId,
      })
    } catch (cause) {
      if (owns() && active()) notify.error({ title: normalizeAppError(cause).message })
    } finally {
      lock.current = false
      setBusy(false)
      if (owns()) refreshWorkbenchPluginCatalog(currentSessionId)
    }
  }

  const entries: PluginEntry[] = []
  for (const source of catalog.data?.sources ?? []) {
    const machine = source.source === "sandbox"
    const title = t(machine ? "fileBrowser.machines" : "fileBrowser.spaces")
    entries.push({
      id: "source:" + source.source, kind: "source", title,
      description: t(machine ? "pluginHub.machineSource" : "pluginHub.spaceSource"),
      attributes: { "data-workbench-source": source.source },
      icon: machine ? <FolderOpen className="text-sky-700 dark:text-sky-400" /> : <Cloud className="text-indigo-600 dark:text-indigo-400" />,
      action: <Switch aria-label={title} checked={source.enabled} disabled={busy}
        onCheckedChange={enabled => void change("sources/" + source.source, { revision: source.revision, enabled })} />,
      detail: { content: <PluginFacts rows={[
        [t("pluginHub.account"), t(source.enabled ? "delegationPlugins.state.enabled" : "delegationPlugins.state.disabled")],
        [t("pluginHub.access"), t(machine ? "pluginHub.machineScope" : "pluginHub.spaceScope")],
      ]} /> },
    })
  }

  return { entries }
}
