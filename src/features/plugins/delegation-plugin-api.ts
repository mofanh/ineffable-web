import { requestApiJson } from "@/lib/api/base-client"

export const delegationPluginsPath = "/gateway/v1/plugins/delegation"

type DelegationPluginManifest = {
  package: { id: string; version: string; digest: string; protocol_version: number }
  tool_name: string
  display_name: string
  description: string
}

export type DelegationPluginRelease = {
  release_url: string
  manifest: DelegationPluginManifest
  manifest_digest: string
}

export type DelegationPluginInstallation = {
  provider_id: string
  plugin_id: string
  manifest_json: DelegationPluginManifest
  release_url: string
  revision: string
  enabled: boolean
  state: "installing" | "installed" | "install_failed" | "removing" | "remove_failed"
  installed_on_sandbox?: boolean
}

export type DelegationPluginTarget = {
  provider_id: string
  display_name: string
  supported: boolean
  online: boolean
}

export type DelegationPluginList = {
  targets: DelegationPluginTarget[]
  plugins: DelegationPluginInstallation[]
}

export function readDelegationPlugins(accessToken: string | null) {
  return requestApiJson<DelegationPluginList>(delegationPluginsPath, { accessToken })
}

export function inspectDelegationRelease(accessToken: string, source: string, proxyUrl?: string) {
  return requestApiJson<DelegationPluginRelease>(`${delegationPluginsPath}/inspect`, {
    method: "POST", accessToken, body: { source, proxy_url: proxyUrl },
  })
}

export function installDelegationPlugin(
  accessToken: string, providerId: string, release: DelegationPluginRelease, proxyUrl?: string,
) {
  return requestApiJson<DelegationPluginInstallation>(delegationPluginsPath, {
    method: "POST", accessToken, body: {
      provider_id: providerId,
      release_url: release.release_url,
      manifest_digest: release.manifest_digest,
      proxy_url: proxyUrl,
    },
  })
}

export function changeDelegationPlugin(
  accessToken: string,
  plugin: DelegationPluginInstallation,
  action: "enable" | "disable" | "remove",
) {
  return requestApiJson<DelegationPluginInstallation>(delegationPluginsPath, {
    method: "PUT", accessToken, body: {
      action, provider_id: plugin.provider_id, plugin_id: plugin.plugin_id, revision: plugin.revision,
    },
  })
}
