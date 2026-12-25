import { isUpgrade } from "./version"
import { documentPermissions } from "./typed"
import { useLayoutEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"
import { Package } from "lucide-react"
import { BotLogo } from "@/features/channels/bot-logo"
import { ErrorState, FormField, FormSection } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { confirm } from "@/lib/app/confirm"
import { notify } from "@/lib/app/notifications"
import { useActionScope } from "@/lib/app/use-action-scope"
import type { PluginEntry } from "../plugin-catalog-row"
import { isPersonalPlugin, packagesPath, pagePath, type Change, type Installation, type Release, type Session } from "./api"
import { ConnectionSummary } from "./connection-summary"
import { usePackageHost } from "./host"
import { dependents, InstallDialog, ReleaseFacts, type InstallTarget } from "./install"
import { useOfficialCatalog } from "./official-catalog"
import { PackageHistory, usePackageOperations } from "./operations"

function Configuration({ installation, busy, save }: {
  installation: Installation
  busy: boolean
  save: (config: Record<string, unknown>) => void
}) {
  const { t } = useTranslation()
  const size = installation.config.page_size
  const initial = typeof size === "number" ? size : 10
  const [pageSize, setPageSize] = useState(String(initial))
  const original = JSON.stringify(installation.config, null, 2)
  const [value, setValue] = useState(original)
  const [error, setError] = useState("")
  function submit() {
    try {
      const config = JSON.parse(value)
      if (!config || typeof config !== "object" || Array.isArray(config) ||
          new TextEncoder().encode(JSON.stringify(config)).length > 8192) throw new Error()
      save(config)
    } catch { setError(t("packages.invalidConfig")) }
  }
  if (installation.manifest.workbench_views?.length) {
    return <FormSection title={t("pluginHub.viewSettings")}>
      <form className="flex flex-wrap items-center gap-3" onSubmit={event => {
        event.preventDefault()
        save({ ...installation.config, page_size: Number(pageSize) })
      }}>
        <label className="flex items-center gap-3 text-sm">
          {t("workbenchPlugins.rowsPerPage")}
          <input className="h-9 w-20 rounded-md border bg-background px-2 max-md:h-11 max-md:text-base"
            type="number" min="1" max="25" name="page_size" required disabled={busy}
            value={pageSize} onChange={event => setPageSize(event.target.value)} />
        </label>
        <Button type="submit" variant="outline" disabled={busy || Number(pageSize) === initial}>{t("common.save")}</Button>
      </form>
    </FormSection>
  }
  const form = <form className="space-y-3" onSubmit={event => { event.preventDefault(); submit() }}>
    <FormField label={t("packages.config")} description={t("packages.configHint")} error={error}>
      <FormControl><Textarea data-package-config className="font-mono" value={value} spellCheck={false} disabled={busy}
        onChange={event => { setValue(event.target.value); setError("") }} /></FormControl>
    </FormField>
    <Button type="submit" variant="outline" size="sm" disabled={busy || value === original}>{t("common.save")}</Button>
  </form>
  return installation.manifest.permissions.some(p => p === "channels.manage" || p === "channels.adapter")
    ? <details className="space-y-3 text-sm"><summary className="cursor-pointer">{t("packages.advanced")}</summary>{form}</details>
    : form
}

export function usePackageManager(session: Session, selected: string | null, discover: boolean) {
  const { t } = useTranslation()
  const scope = useActionScope(selected ?? "")
  const host = usePackageHost()
  const catalog = host?.catalog.data
  const selection = catalog?.installed.find(row => selected === "page:" + row.manifest.id || selected === "package:" + row.manifest.id)
  const operations = usePackageOperations(session, JSON.stringify([session.expectedSessionId, selected, discover,
    selection?.revision, selection?.digest, selection?.binding]))
  const [target, setTarget] = useState<InstallTarget>()
  const { clear } = operations
  useLayoutEffect(() => { setTarget(undefined); clear() }, [selected, discover, clear])
  useLayoutEffect(() => {
    if (!catalog?.admin && (target === "upload" || target?.official)) setTarget(undefined)
  }, [catalog?.admin, target])

  const entries: PluginEntry[] = []
  const open = (next: InstallTarget) => { operations.clear(); setTarget(next) }
  const official = useOfficialCatalog({
    session, catalog, enabled: discover, selected, blocked: operations.blocked || !!host?.catalog.error, open,
  })
  async function change(request: Change) {
    const receipt = await operations.send(request.id, packagesPath + "/change", request)
    if (receipt) notify.success({ title: t("packages.saved") })
    return Boolean(receipt)
  }
  function impact(id: string) {
    const names = dependents(catalog, id).filter(item => item.active).map(item => item.manifest.name)
    return names.length ? t("packages.dependentImpact", { names: names.join(", ") }) : ""
  }
  async function toggle(enabled: boolean, current: Installation) {
    const { manifest: { id, name }, digest, revision } = current
    const grant = enabled ? documentPermissions(current.manifest) : undefined
    const description = grant ? t("packages.confirmDocument", { permissions: grant.join(", "), digest }) : !enabled && impact(id)
    if (description) {
      const active = scope()
      const accepted = await confirm({
        title: grant ? name : t("packages.disablePrompt", { name }), description,
        confirmLabel: t(grant ? "packages.grant" : "packages.disable"),
      })
      if (!accepted || !active()) return
    }
    await change({ action: enabled ? "enable" : "disable", id, digest, revision, confirmed_permissions: grant })
  }
  async function retire(row: Release) {
    const active = scope()
    const { name, version, id } = row.manifest
    const accepted = await confirm({
      title: t("packages.retirePrompt", { name, version }),
      description: t("packages.retireHint"), variant: "destructive", confirmLabel: t("packages.retire"),
    })
    if (accepted && active()) await change({ action: "retire", id, digest: row.digest, revision: null })
  }
  async function remove(row: Release, current?: Installation) {
    const active = scope()
    const { name, version, id } = row.manifest
    const accepted = await confirm({
      title: current ? t("workbenchPlugins.removePrompt", { name }) : t("packages.withdrawPrompt", { name, version }),
      description: [t(current ? "packages.removeHint" : "packages.withdrawHint"), impact(id)].filter(Boolean).join(" "), variant: "destructive",
      confirmLabel: t(current ? "workbenchPlugins.remove" : "packages.withdraw"),
    })
    if (!accepted || !active()) return
    await change({ action: current ? "uninstall" : "revoke", id, digest: row.digest, revision: current?.revision ?? null })
  }
  const releases = new Map<string, Release[]>()
  for (const release of catalog?.available ?? []) {
    const id = release.manifest.id
    if (!releases.has(id)) releases.set(id, [])
    releases.get(id)!.push(release)
  }
  const builtin = new Map<string, Installation>()
  const installations = new Map<string, Installation>()
  for (const row of catalog?.installed ?? []) {
    if (row.builtin) {
      if (row.active && row.enabled && row.approved && row.manifest.id === "ineffable.builtin." + row.builtin) {
        builtin.set(row.builtin, row)
      }
    } else {
      installations.set(row.manifest.id, row)
    }
  }
  for (const id of installations.keys()) if (!releases.has(id)) releases.set(id, [])
  for (const [id, versions] of releases) {
    versions.sort((a, b) => isUpgrade(a.manifest.version, b.manifest.version) ? -1 :
      isUpgrade(b.manifest.version, a.manifest.version) ? 1 : 0)
    const current = installations.get(id)
    const release = current ?? versions.find(item => item.approved) ?? versions[0]
    const { manifest, digest, approved } = release
    const personal = isPersonalPlugin(manifest)
    const previous = versions.find(item => item.approved && item.digest === current?.previous_digest)
    const module = host?.active.find(item => item.installation.manifest.id === id)?.module
    const busy = operations.blocked
    const revision = current?.revision ?? null
    const active = Boolean(current?.active && current.enabled && current.approved)
    const ready = manifest.api_version === 3 ? active && !!current?.binding : !!module
    const entryId = "package:" + id
    const status = !approved ? t("packages.withdrawn") : !current ? t("pluginHub.available")
      : !current.enabled ? t("builtin.disabled") : !active ? t("packages.inactive")
        : manifest.api_version === 3 ? t(ready ? "packages.active" : "packages.inactive")
          : t("packages.active") + " · " + t(module ? "packages.webReady" : module === null ? "packages.webFailed" : "common.loading")
    entries.push({
      id: entryId, kind: current ? "installed" : "available", title: manifest.name,
      version: manifest.version, description: manifest.description, keywords: [manifest.publisher, ...manifest.actions],
      attributes: { "data-package-id": id, "data-package-version": manifest.version, "data-package-ready": String(ready) },
      icon: <BotLogo id={id} fallback={<Package className="text-primary" />} />,
      status: personal ? `${t("packages.personal")} · ${status}` : status,
      action: current ? <Switch aria-label={manifest.name} disabled={busy || !approved} checked={current.enabled}
        onCheckedChange={enabled => void toggle(enabled, current)} />
        : approved && <Button size="sm" variant="outline" disabled={busy} data-package-install={id}
          onClick={() => open({ release })}>{t("workbenchPlugins.install")}</Button>,
      detail: {
        actions: current && <>
          {ready && manifest.slots.includes("page") && <Button asChild size="sm">
            <Link to={pagePath(id)}>{t("packages.open")}</Link>
          </Button>}
          {previous && <Button size="sm" variant="outline" data-package-rollback disabled={busy}
            onClick={() => open({ release: previous, current, rollback: true })}>{t("packages.rollback")}{personal && ` · ${previous.manifest.version}`}</Button>}
          <Button size="sm" variant="outline" className="text-destructive" disabled={busy} data-package-remove
            onClick={() => void remove(current, current)}>{t("workbenchPlugins.remove")}</Button>
        </>,
        content: selected === entryId && <>
          {module && manifest.slots.includes("detail") && module.view.body && module.view.body.trim() !== manifest.description.trim() &&
            <p className="text-sm wrap-anywhere whitespace-pre-line">{module.view.body}</p>}
          {active && module === null && <Button variant="outline" size="sm" onClick={() => host?.retry(id)}>{t("packages.retryWeb")}</Button>}
          {active && current && <ConnectionSummary installation={current} session={session} />}
          <ReleaseFacts release={release} catalog={catalog} links />
          {current && approved && manifest.api_version !== 3 && <Configuration key={revision} installation={current} busy={busy || !active}
            save={config => void change({ action: "configure", id, digest, revision, config })} />}
          <FormSection title={t("packages.versions")}>
            {versions.map(row => <div key={row.digest} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 wrap-anywhere">{row.manifest.version} · <code title={row.digest}>{row.digest.slice(0, 12)}</code>
                {personal && <span className="block text-xs text-muted-foreground">
                  {row.manifest.permissions.join(", ") || t("packages.noPermissions")}
                </span>}
              </span>
              {!row.approved ? <span className="text-muted-foreground">{t("packages.withdrawn")}</span>
                : row.digest === current?.digest ? <span className="text-muted-foreground">{t("pluginHub.installed")}</span>
                  : current && !isUpgrade(row.manifest.version, current.manifest.version) ? null
                  : <Button size="sm" variant="outline" disabled={busy} data-package-version={row.manifest.version}
                    onClick={() => open({ release: row, current })}>{t(current ? "packages.switch" : "workbenchPlugins.install")}</Button>}
              {personal && row.approved && row.digest !== current?.digest && row.digest !== current?.previous_digest &&
                <Button size="sm" variant="ghost" className="text-destructive" disabled={busy}
                  data-package-retire={row.manifest.version} onClick={() => void retire(row)}>{t("packages.retire")}</Button>}
              {catalog?.admin && row.approved && !personal && !isPersonalPlugin(row.manifest) && <Button size="sm" variant="ghost" className="text-destructive" disabled={busy}
                data-package-revoke={row.manifest.version} onClick={() => void remove(row)}>{t("packages.withdraw")}</Button>}
            </div>)}
          </FormSection>
          <PackageHistory id={id} session={session} />
        </>,
      },
    })
  }
  return {
    builtin, entries, official, operations, resource: host?.catalog, upload: catalog?.admin ? () => open("upload") : undefined,
    feedback: <>
      <ErrorState error={host?.catalog.error} onRetry={host?.catalog.reload} />
      {!!(catalog?.incompatible?.installed || catalog?.incompatible?.available) &&
        <p className="text-sm text-muted-foreground">{t("packages.unsupported")}</p>}
      {!target && operations.feedback}
      {catalog && !host?.catalog.isRefreshing && selected?.startsWith("package:") && !entries.some(entry => entry.id === selected) &&
        <p className="text-sm text-muted-foreground">{t("pluginHub.unavailable")}</p>}
    </>,
    renderDialog: (onInstall: (request: Change) => void) => target && catalog && (catalog.admin || (target !== "upload" && !target.official))
      ? <InstallDialog session={session} catalog={catalog} operations={operations} target={target}
          officialError={host?.catalog.error ? t("packages.stale") : official.previewError(target)}
          change={async request => {
            const saved = await change(request)
            if (saved && request.action === "install") onInstall(request)
            return saved
          }}
          close={() => setTarget(undefined)} /> : null,
  }
}
