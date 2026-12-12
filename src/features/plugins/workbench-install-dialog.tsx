import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { AppDialog, AppDialogFooter } from "@/components/app"
import { Button } from "@/components/ui/button"
import { useAuthSession } from "@/features/auth/app-session"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { useActionScope } from "@/lib/app/use-action-scope"
import { WorkbenchFacts } from "./plugin-details"
import {
  pluginNameKey, refreshWorkbenchPluginCatalog, workbenchPluginsPath,
  type WorkbenchManifest, type WorkbenchInstallation,
} from "./workbench-plugin-api"

export type InstallSource = { catalog: string } | { file: File; expected?: { id: string; revision: string } } | "paste"

type Preview = {
  manifest: WorkbenchManifest
  current: WorkbenchInstallation | null
  action: "install" | "update" | "unchanged"
  digest: string
}

const limit = 16 * 1024

function describeFailure(cause: unknown) {
  const error = normalizeAppError(cause)
  if (error.message === "plugin_version_not_newer") return "pluginHub.notNewer"
  if (error.message === "Ineffable plugin IDs are reserved for catalog releases") return "pluginHub.reserved"
  if (error.message === "workbench plugin installation limit reached") return "pluginHub.capacity"
  if (error.status === 409) return "pluginHub.changed"
  if (cause instanceof SyntaxError || cause instanceof RangeError || [400, 413, 422].includes(error.status ?? 0)) {
    return "workbenchPlugins.invalidManifest"
  }
  return "pluginHub.tryAgain"
}

export function WorkbenchInstallDialog({ source, close, locked }: { source: InstallSource; close: () => void; locked: boolean }) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const scope = useActionScope(currentSessionId ?? "")
  const [text, setText] = useState("")
  const [preview, setPreview] = useState<Preview>()
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const catalog = source !== "paste" && "catalog" in source ? source.catalog : undefined
  const file = source !== "paste" && "file" in source ? source.file : undefined
  const name = preview && pluginNameKey(preview.manifest.id)
  const removed = preview?.current?.manifest.views.filter(before =>
    !preview.manifest.views.some(after => after.id === before.id && after.source === before.source)) ?? []
  function fillExample() {
    setError("")
    setText(JSON.stringify({
      schema_version: 1, id: "personal.activity", version: "1.0.0",
      name: t("pluginHub.exampleTitle"), description: t("pluginHub.exampleDescription"),
      views: [{ id: "tasks", name: t("pluginHub.background_tasks"), source: "background_tasks" }],
    }, null, 2))
  }
  const unchanged = preview?.action === "unchanged"

  useEffect(() => {
    if (!file) return
    let live = true
    if (file.size > limit) {
      setError(t("workbenchPlugins.invalidManifest"))
      return
    }
    void file.text().then(value => {
      if (!live) return
      setText(value)
      if (!value.trim()) setError(t("workbenchPlugins.invalidManifest"))
    }, () => { if (live) setError(t("workbenchPlugins.invalidManifest")) })
    return () => { live = false }
  }, [file, t])

  async function submit() {
    if (locked || !currentSessionId || pending.current || unchanged) return
    const active = scope()
    const owns = captureAuthSession(accessToken, currentSessionId)
    pending.current = true
    setBusy(true)
    setError("")
    try {
      const body = catalog ? { source: "catalog", id: catalog }
        : { source: "manifest", manifest: preview?.manifest ?? JSON.parse(text) as unknown }
      const options = { accessToken, expectedSessionId: currentSessionId, method: "POST" as const }
      if (!preview) {
        if (new Blob([JSON.stringify({ ...body, expected_digest: "sha256:" + "0".repeat(64), revision: "0".repeat(36) })]).size > limit) throw new RangeError()
        const result = await requestApiJson<Preview>(workbenchPluginsPath + "/inspect", { ...options, body })
        if (!active() || !owns()) return
        if (source !== "paste" && "file" in source && source.expected &&
          (source.expected.id !== result.manifest.id || source.expected.revision !== result.current?.revision)) {
          setError(t("pluginHub.updateTarget"))
          refreshWorkbenchPluginCatalog(currentSessionId)
          return
        }
        if (result.action === "unchanged") refreshWorkbenchPluginCatalog(currentSessionId)
        setPreview(result)
        return
      }
      await requestApiJson(workbenchPluginsPath, {
        ...options, body: { ...body, revision: preview.current?.revision, expected_digest: preview.digest },
      })
      if (!owns()) return
      refreshWorkbenchPluginCatalog(currentSessionId)
      if (active()) close()
    } catch (cause) {
      if (!owns()) return
      if (preview || normalizeAppError(cause).status === 409) refreshWorkbenchPluginCatalog(currentSessionId)
      if (!active()) return
      setError(t(describeFailure(cause)))
      setPreview(undefined)
    } finally {
      pending.current = false
      if (active() && owns()) setBusy(false)
    }
  }

  return <AppDialog open title={t("pluginHub.workbenchInstall")} maxWidth="lg"
    description={t("pluginHub.manifestHint")} onOpenChange={open => { if (!open) close() }}
    footer={<AppDialogFooter>
      <Button variant="outline" onClick={close}>{t(unchanged || busy ? "common.close" : "common.cancel")}</Button>
      {!unchanged && <Button disabled={locked || busy || (!catalog && !text.trim())} onClick={() => void submit()}>
        {t(!preview ? "pluginHub.preview" : preview.current ? "pluginHub.update" : "workbenchPlugins.install")}
      </Button>}
    </AppDialogFooter>}>
    <div className="space-y-3">
      {file && <p className="text-xs wrap-anywhere text-muted-foreground">{file.name}</p>}
      {preview ? <>
        <div className="space-y-1">
          <h3 className="text-sm font-medium wrap-anywhere">{name ? t(name) : preview.manifest.name} · {preview.current && !unchanged && preview.current.manifest.version + " → "}{preview.manifest.version}</h3>
          <p className="text-sm wrap-anywhere text-muted-foreground">{name ? t("workbenchPlugins.activityDescription") : preview.manifest.description}</p>
        </div>
        <WorkbenchFacts manifest={preview.manifest} />
        {removed.length > 0 && <p className="text-sm wrap-anywhere">
          {t("pluginHub.removed", { names: removed.map(view => name ? t(`pluginHub.${view.source}`) : view.name).join(", ") })}
        </p>}
        {preview.current && <p role="status" className="text-sm">
          {t(unchanged ? "pluginHub.current" : preview.current.enabled ? "pluginHub.keepOn" : "pluginHub.keepOff")}
        </p>}
      </> : catalog ? <p className="text-sm">{catalog}</p> :
        <>
        {!text && !file && <Button type="button" variant="outline" size="sm" onClick={fillExample}>
          {t("pluginHub.example")}
        </Button>}
        <textarea className="min-h-44 w-full rounded-lg border bg-background p-3 font-mono text-sm"
          disabled={busy} spellCheck={false} maxLength={limit} value={text} aria-label={t("pluginHub.json")}
          onChange={event => { setText(event.target.value); setError("") }} />
        <p className="text-xs text-muted-foreground">{t("pluginHub.sources")}</p>
        </>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  </AppDialog>
}
