import type { Catalog, Change, Installation, OfficialCatalog, PackageVersion } from "./api"
import { isUpgrade } from "./version"

export type OfficialPlan = {
  release: PackageVersion
  current?: Installation
  dependencies: PackageVersion[]
  issue?: { key: string; name?: string; installedId?: string; limit?: number }
}

// Preview the exact operations the administrator is about to approve. The
// Gateway recomputes the closure and verifies each digest at commit time.
export function officialPlans(store: OfficialCatalog, catalog: Catalog) {
  const official = new Map(store.packages.map(row => [row.manifest.id, row]))
  const installed = new Map(catalog.installed.map(row => [row.manifest.id, row]))
  const withdrawn = new Set(catalog.available.filter(row => !row.approved).map(row => row.digest))
  return store.packages.map((release): OfficialPlan => {
    const { id, publisher, version } = release.manifest
    const current = installed.get(id)
    const dependencies: PackageVersion[] = []
    const plan = { release, current, dependencies }
    if (current && (current.builtin || current.manifest.publisher !== publisher)) {
      return { ...plan, issue: { key: "official.publisherConflict", name: current.manifest.name } }
    }
    if (withdrawn.has(release.digest)) return { ...plan, issue: { key: "packages.withdrawn" } }
    if (current?.digest === release.digest) {
      if (!current.approved) return { ...plan, issue: { key: "packages.withdrawn" } }
      if (!current.enabled) return { ...plan, issue: { key: "builtin.disabled" } }
      if (!current.active) {
        const paused = current.manifest.dependencies.map(id => installed.get(id)).find(row => row && !row.active)
        return { ...plan, issue: {
          key: "packages.inactive", name: paused?.manifest.name, installedId: paused?.manifest.id,
        } }
      }
      return { ...plan, issue: { key: "pluginHub.installed" } }
    }
    if (current && !isUpgrade(version, current.manifest.version)) {
      return { ...plan, issue: { key: "pluginHub.machineOrder" } }
    }
    const seen = new Set<string>()
    const visiting = new Set([id])
    function visit(dependency: string): OfficialPlan["issue"] {
      if (seen.has(dependency)) return
      const row = official.get(dependency)
      if (!row || visiting.has(dependency)) return { key: "official.unavailable", name: dependency }
      const existing = installed.get(dependency)
      const name = row.manifest.name
      if (existing) {
        const installedId = existing.manifest.id
        if (existing.builtin || existing.manifest.publisher !== row.manifest.publisher) {
          return { key: "official.publisherConflict", name, installedId }
        }
        if (!existing.enabled) return { key: "official.enableFirst", name, installedId }
        if (!existing.active || !existing.approved) return { key: "official.unavailable", name, installedId }
      } else {
        if (withdrawn.has(row.digest)) return { key: "official.unavailable", name }
        visiting.add(dependency)
        for (const child of row.manifest.dependencies) {
          const issue = visit(child)
          if (issue) return issue
        }
        visiting.delete(dependency)
        dependencies.push(row)
      }
      seen.add(dependency)
    }
    for (const dependency of release.manifest.dependencies) {
      const issue = visit(dependency)
      if (issue) return { ...plan, issue }
    }
    if (dependencies.length + 1 > store.max_install) {
      return { ...plan, issue: { key: "official.installLimit", limit: store.max_install } }
    }
    return plan
  })
}

export function officialRequest(store: OfficialCatalog, plan: OfficialPlan): NonNullable<Change["official"]> {
  return {
    registry_digest: store.registry_digest,
    dependencies: plan.dependencies.map(({ manifest, digest }) => ({ id: manifest.id, digest })),
  }
}

export const officialErrorKeys = new Map([
  ["official_registry_changed", "official.changed"],
  ["official_download_failed", "official.download"],
  ["official_runtime_unsupported", "official.runtime"],
  ["official_dependency_unavailable", "official.dependencyError"],
  ["official_signature_invalid", "official.signature"],
])
