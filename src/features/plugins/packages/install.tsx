import { useRef, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { AppDialog, AppDialogFooter, ErrorState, FormField, Notice } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { useActionScope } from "@/lib/app/use-action-scope"
import { onebotPackage, qqPackage } from "@/features/channels/adapters"
import { PluginFacts } from "../plugin-details"
import { packagesPath, type Bundle, type Catalog, type Change, type Installation, type Preview, type Release, type Session } from "./api"
import type { usePackageOperations } from "./operations"

const permissionKeys = new Map([
  ["workbench.views", "pluginHub.viewPermission"],
  ["delegation.execute", "delegationPlugins.permission"],
  ["files.metadata", "packages.filesPermission"], ["compute", "packages.compute"],
  ["channels.manage", "packages.channelPermission"], ["channels.adapter", "packages.adapterPermission"],
])

export function ReleaseFacts({ release }: { release: Release }) {
  const { t } = useTranslation()
  const { manifest, digest } = release
  return <PluginFacts rows={[
    [t("pluginHub.identity"), manifest.id],
    [t("packages.publisher"), manifest.publisher],
    ...(manifest.delegation ? [
      [t("delegationPlugins.contract"), manifest.delegation.tool_name + " · v" + manifest.delegation.package.version],
      [t("pluginHub.runner"), <code className="text-xs">{manifest.delegation.package.digest}</code>],
    ] as [string, ReactNode][] : []),
    ...(manifest.channel?.endpoints?.base
      ? [[t("packages.endpoint"), manifest.channel.endpoints.base] as [string, string]]
      : []),
    [t("packages.digest"), <code className="text-xs">{digest}</code>],
    [t("packages.permissions"), manifest.permissions.map(key => {
      const label = permissionKeys.get(key)
      return <div key={key}>{label ? t(label) + " · " : ""}{key}</div>
    })],
    ...(manifest.workbench_views?.length ? [[t("pluginHub.views"), manifest.workbench_views.map(
      view => view.name + " · " + t(`pluginHub.${view.source}`),
    ).join(", ")] as [string, string]] : []),
    [t("packages.dependencies"), manifest.dependencies.join(", ") || "—"],
    [t("packages.actions"), manifest.actions.join(", ") || "—"],
  ]} />
}

type Target = { release: Release; current?: Installation; rollback?: boolean }
type Summary = Preview & { bundle?: Bundle }
export function InstallDialog({ session, catalog, target, operations, change, close }: {
  session: Session
  catalog: Catalog
  target: Target | "upload"
  operations: ReturnType<typeof usePackageOperations>
  change: (request: Change) => Promise<boolean>
  close: () => void
}) {
  const { t } = useTranslation()
  const scope = useActionScope(session.expectedSessionId)
  const inspecting = useRef(false)
  const [checking, setChecking] = useState(false)
  const [file, setFile] = useState<File>()
  const [error, setError] = useState("")
  const upload = target === "upload"
  const rollback = !upload && target.rollback
  const [preview, setPreview] = useState<Summary | undefined>(() => upload ? undefined : {
    ...target.release, revision: target.current?.revision ?? null,
    added_permissions: target.release.manifest.permissions.filter(permission => !target.current?.manifest.permissions.includes(permission)),
  })
  const current = catalog.installed.find(row => row.manifest.id === preview?.manifest.id)
  const removedViews = current?.manifest.workbench_views?.filter(previous =>
    !preview?.manifest.workbench_views?.some(next => previous.id === next.id && previous.source === next.source))
  const stale = preview && ((current?.revision ?? null) !== preview.revision ||
    (!upload && !catalog.available.some(row => row.approved && row.digest === preview.digest)))
  const busy = checking || operations.busy
  async function inspect() {
    if (!file || inspecting.current) return
    inspecting.current = true
    const active = scope()
    setChecking(true)
    setError("")
    try {
      let bundle: Bundle
      try {
        if (file.size > 512 * 1024) throw new Error()
        bundle = JSON.parse(await file.text())
        if (typeof bundle?.payload !== "string" || typeof bundle.signature !== "string" ||
          Object.keys(bundle).length !== 2) throw new Error()
      } catch {
        if (active()) setError(t("packages.invalid"))
        return
      }
      if (!active()) return
      const checked = await requestApiJson<Preview>(packagesPath + "/inspect", { ...session, method: "POST", body: { bundle } })
      if (active()) setPreview({ ...checked, bundle })
    } catch (cause) {
      if (active()) setError(normalizeAppError(cause).message)
    } finally {
      inspecting.current = false
      if (active()) setChecking(false)
    }
  }
  async function apply() {
    if (!preview || stale || operations.blocked || (rollback && !current)) return
    const active = scope()
    const saved = await change({
      id: preview.manifest.id, digest: rollback ? current!.digest : preview.digest,
      action: rollback ? "rollback" : "install", revision: preview.revision, bundle: preview.bundle,
    })
    if (saved && active()) close()
  }
  return <AppDialog open maxWidth="lg" title={t(upload ? "packages.upload" : rollback ? "packages.rollback" : "packages.install")}
    description={t(preview ? upload ? "packages.approveHint" : rollback ? "packages.rollbackHint" : "packages.installHint" : "packages.checkHint")}
    onOpenChange={open => { if (!open && !busy) close() }} footer={<AppDialogFooter>
      <Button variant="outline" disabled={busy} onClick={close}>{t("common.cancel")}</Button>
      <Button disabled={busy || operations.blocked || Boolean(stale) || (!preview && !file)} data-package-submit={preview ? "install" : "inspect"}
        onClick={() => void (preview ? apply() : inspect())}>
        {t(preview ? rollback ? "packages.rollback" : "packages.install" : "packages.inspect")}
      </Button>
    </AppDialogFooter>}>
    <div className="space-y-4">
      {preview ? <>
        <div data-package-preview={preview.manifest.id}>
          <h3 className="text-sm font-medium wrap-anywhere">{preview.manifest.name} · {current && current.manifest.version + " → "}{preview.manifest.version}</h3>
          <p className="text-sm wrap-anywhere text-muted-foreground">{preview.manifest.description}</p>
          <p className="mt-2 text-xs wrap-anywhere text-muted-foreground">{t("pluginHub.origin")} · {file?.name || t("packages.catalog")}</p>
        </div>
        {!rollback && (preview.manifest.id === qqPackage || preview.manifest.id === onebotPackage) &&
          <Notice tone="warning">{t(preview.manifest.id === qqPackage ? "channels.qqAdoption" : "channels.onebotAdoption")}</Notice>}
        <ReleaseFacts release={preview} />
        {preview.manifest.workbench_views?.length && !rollback
          ? <p className="text-sm text-muted-foreground">{t("pluginHub.workbenchMigration")}</p>
          : current && !rollback && <p className="text-sm text-muted-foreground">{t("packages.upgradeHint")}</p>}
        {removedViews && removedViews.length > 0 &&
          <Notice tone="warning">{t("pluginHub.removed", { names: removedViews.map(view => view.name).join(", ") })}</Notice>}
        {preview.added_permissions.length > 0 && <Notice tone="warning">{t("packages.newPermissions", { names: preview.added_permissions.join(", ") })}</Notice>}
        {stale && <ErrorState error={t("packages.stale")} />}
      </> : <FormField label={t("packages.bundle")}>
        <FormControl><Input type="file" accept="application/json,.json" disabled={busy} onChange={event => {
          setFile(event.target.files?.[0]); setError("")
        }} /></FormControl>
      </FormField>}
      <ErrorState error={error} />
      {operations.feedback}
    </div>
  </AppDialog>
}
