import { useRef, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"
import { AppDialog, AppDialogFooter, ErrorState, FormField, Notice } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { BotLogo } from "@/features/channels/bot-logo"
import { requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { useActionScope } from "@/lib/app/use-action-scope"
import { PluginFacts } from "../plugin-details"
import {
  detailPath, format, officialDetailPath, packagesPath, serviceOperations, type Bundle, type Catalog, type Change,
  type Installation, type OfficialCatalog, type PackageVersion, type Preview, type Session,
} from "./api"
import { officialRequest, type OfficialPlan } from "./official-plan"
import type { usePackageOperations } from "./operations"
import { documentPermissions, supports } from "./typed"

const permissionKeys = new Map([
  ["workbench.views", "pluginHub.viewPermission"],
  ["document.read", "packages.readDocument"], ["document.write", "packages.writeDocument"],
  ["delegation.execute", "delegationPlugins.permission"],
  ["files.metadata", "packages.filesPermission"], ["compute", "packages.compute"],
  ["workspace.metadata", "packages.workspacePermission"], ["agent.tools", "packages.toolsPermission"],
  ["channels.manage", "packages.channelPermission"], ["channels.adapter", "packages.adapterPermission"],
])

export function dependents(catalog: Catalog | null | undefined, id: string) {
  const downstream = new Map<string, Installation[]>()
  for (const installed of catalog?.installed ?? []) {
    for (const dependency of installed.manifest.dependencies) {
      const followers = downstream.get(dependency) ?? []
      followers.push(installed)
      downstream.set(dependency, followers)
    }
  }
  const seen = new Set([id])
  const result: Installation[] = []
  for (const provider of seen) {
    for (const consumer of downstream.get(provider) ?? []) {
      if (seen.has(consumer.manifest.id)) continue
      seen.add(consumer.manifest.id)
      result.push(consumer)
    }
  }
  return result
}

export function ReleaseFacts({ release, catalog, official, links = false }: {
  release: PackageVersion
  catalog?: Catalog | null
  official?: OfficialCatalog
  links?: boolean
}) {
  const { t } = useTranslation()
  const { manifest, digest } = release
  const services = serviceOperations(manifest)
  const handlers = new Set(services.map(([, op]) => op.handler))
  const local = manifest.actions.filter(id => !handlers.has(id))
  const consumers = dependents(catalog, manifest.id)
  const imports = Object.values(manifest.imports ?? {})
  const exports = Object.entries(manifest.exports ?? {})
  const relations: [string, ReactNode][] = []
  function plugin(id: string) {
    const installed = catalog?.installed.find(item => item.manifest.id === id)
    const available = catalog?.available.find(item => item.manifest.id === id && item.approved)
    const offered = official?.packages.find(item => item.manifest.id === id)
    const label = (installed ?? offered ?? available)?.manifest.name ?? id
    const link = installed ? detailPath(id) : offered ? officialDetailPath(id) : available && detailPath(id)
    return <div key={id}>
      {links && link ? <Link className="text-primary hover:underline" to={link}>{label}</Link> : label}
      {!installed ? " · " + t("packages.notInstalled") : !installed.active && " · " + t("packages.paused")}
    </div>
  }
  if (consumers.length) relations.push([t("packages.consumers"), consumers.map(item => plugin(item.manifest.id))])
  if (imports.length) relations.push([t("packages.imports"), imports.map(({ from, service, method }, index) =>
    <div key={index}>{from} · <code className="text-xs">{service}.{method}</code></div>)])
  if (exports.length) relations.push([t("packages.exports"), exports.map(([name, methods]) =>
    <div key={name}><code className="text-xs">{name}</code> · {Object.keys(methods).join(", ")}</div>)])
  if (services.length) relations.push([t("packages.scope"), t(manifest.api_version === 3 ? "packages.typedScope" : "packages.directoryScope")])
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
    [t("packages.dependencies"), manifest.dependencies.length ? manifest.dependencies.map(plugin) : "—"],
    ...relations,
    [t("packages.actions"), services.length ? <div className="space-y-2">
      {services.map(([id, operation]) => <div key={id} data-package-declaration={id}>
        <div>{operation.title} · {operation.surfaces.map(surface => t(surface === "tool" ? "packages.tool" : "packages.page")).join(" / ")}</div>
        <code className="text-xs">{id}</code>
        <p className="text-muted-foreground">{operation.description}</p>
        {"document" in operation && operation.document && <p>{t(operation.document === "write" ? "packages.writeDocument" : "packages.readDocument")}</p>}
      </div>)}
      {local.length > 0 && <div>{local.join(", ")}</div>}
    </div> : local.join(", ") || "—"],
  ]} />
}

export type InstallTarget = "upload" | {
  release: PackageVersion
  current?: Installation
  rollback?: boolean
  official?: { store: OfficialCatalog; plan: OfficialPlan }
}
type Summary = Omit<Preview, "approved"> & { bundle?: Bundle }
export function InstallDialog({ session, catalog, target, officialError, operations, change, close }: {
  session: Session
  catalog: Catalog
  target: InstallTarget
  officialError?: string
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
  const official = upload ? undefined : target.official
  const rollback = !upload && target.rollback
  const [preview, setPreview] = useState<Summary | undefined>(() => upload ? undefined : {
    ...target.release, revision: target.current?.revision ?? null,
    added_permissions: target.release.manifest.permissions.filter(permission => !target.current?.manifest.permissions.includes(permission)),
  })
  const current = catalog.installed.find(row => row.manifest.id === preview?.manifest.id)
  const removedViews = current?.manifest.workbench_views?.filter(previous =>
    !preview?.manifest.workbench_views?.some(next => previous.id === next.id && previous.source === next.source))
  const stale = preview && ((current?.revision ?? null) !== preview.revision ||
    (official ? officialError !== undefined : !upload && !catalog.available.some(row => row.approved && row.digest === preview.digest)))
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
      const checked = await requestApiJson<Preview>(packagesPath + "/inspect" + format, { ...session, method: "POST", body: { bundle } })
      if (!supports(checked.manifest)) { if (active()) setError(t("packages.unsupported")); return }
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
      confirmed_permissions: documentPermissions(preview.manifest),
      official: official && officialRequest(official.store, official.plan),
    })
    if (saved && active()) close()
  }
  return <AppDialog open maxWidth="lg" title={t(upload ? "packages.upload" : rollback ? "packages.rollback" : "packages.install")}
    description={t(official ? "official.approve" : preview ? upload ? "packages.approveHint" : rollback ? "packages.rollbackHint" : "packages.installHint" : "packages.checkHint")}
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
          <h3 className="flex items-center gap-2 text-sm font-medium wrap-anywhere">
            <BotLogo id={preview.manifest.id} />
            <span>{preview.manifest.name} · {current && current.manifest.version + " → "}{preview.manifest.version}</span>
          </h3>
          <p className="text-sm wrap-anywhere text-muted-foreground">{preview.manifest.description}</p>
          <p className="mt-2 text-xs wrap-anywhere text-muted-foreground">{t("pluginHub.origin")} · {official
            ? t(official.store.source === "github" ? "official.github" : "official.bundled", { tag: official.store.tag })
            : file?.name || t("packages.catalog")}</p>
        </div>
        {official && official.plan.dependencies.length > 0 && <section className="space-y-2 rounded-lg border p-3">
          <h4 className="text-sm font-medium">{t(stale ? "packages.dependencies" : "official.together")}</h4>
          {official.plan.dependencies.map(row => <div key={row.manifest.id} data-official-dependency={row.manifest.id}>
            <p className="flex items-center gap-2 text-sm font-medium wrap-anywhere">
              <BotLogo id={row.manifest.id} />
              <span>{row.manifest.name} · {row.manifest.version}</span>
            </p>
            <ReleaseFacts release={row} catalog={catalog} official={official.store} />
          </div>)}
        </section>}
        <ReleaseFacts release={preview} catalog={catalog} official={official?.store} />
        {preview.manifest.workbench_views?.length && !rollback
          ? <p className="text-sm text-muted-foreground">{t("pluginHub.workbenchMigration")}</p>
          : current && !rollback && <p className="text-sm text-muted-foreground">{t("packages.upgradeHint")}</p>}
        {removedViews && removedViews.length > 0 &&
          <Notice tone="warning">{t("pluginHub.removed", { names: removedViews.map(view => view.name).join(", ") })}</Notice>}
        {preview.added_permissions.length > 0 && <Notice tone="warning">{t("packages.newPermissions", { names: preview.added_permissions.join(", ") })}</Notice>}
        {stale && <ErrorState error={officialError ?? t("packages.stale")} />}
      </> : <FormField label={t("packages.bundle")}>
        <FormControl><Input type="file" accept="application/json,.json" disabled={busy} onChange={event => {
          const chosen = event.target.files?.[0]
          const name = chosen?.name.toLowerCase()
          const invalid = name === "publisher.json" ? t("official.publisherFile") : name?.endsWith(".zip") ? t("official.zip") : ""
          setFile(invalid ? undefined : chosen)
          setError(invalid)
        }} /></FormControl>
      </FormField>}
      <ErrorState error={error} />
      {operations.feedback}
    </div>
  </AppDialog>
}
