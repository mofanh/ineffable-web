import { useTranslation } from "react-i18next"

const permissionKeys = new Map([
  ["workbench.views", "pluginHub.viewPermission"],
  ["document.read", "packages.readDocument"], ["document.write", "packages.writeDocument"],
  ["delegation.execute", "delegationPlugins.permission"],
  ["files.metadata", "packages.filesPermission"], ["compute", "packages.compute"],
  ["workspace.metadata", "packages.workspacePermission"], ["agent.tools", "packages.toolsPermission"],
  ["channels.manage", "packages.channelPermission"], ["channels.adapter", "packages.adapterPermission"],
])

export function PackagePermissions({ permissions }: { permissions: string[] }) {
  const { t } = useTranslation()
  if (!permissions.length) return <span>{t("packages.noPermissions")}</span>
  return <>{permissions.map(key => {
    const label = permissionKeys.get(key)
    return <div key={key}>{label ? t(label) + " · " : ""}<bdi>{key}</bdi></div>
  })}</>
}
