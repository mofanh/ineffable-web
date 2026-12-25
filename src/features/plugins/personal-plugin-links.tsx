import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"
import { Button } from "@/components/ui/button"
import { detailPath, isPersonalPlugin, pagePath } from "./packages/api"
import { usePackageHost } from "./packages/host"

// The decision is not a receipt. Only link to an actual personal installation
// in this session's authorized catalog, never to a URL supplied by a plugin.
export function PersonalPluginLinks({ id, digest, revision }: { id: string; digest: string; revision?: string }) {
  const { t } = useTranslation()
  const host = usePackageHost()
  const current = host?.catalog.data?.installed.find(item => item.manifest.id === id && isPersonalPlugin(item.manifest))
  if (!current || host?.catalog.error || current.digest !== digest || (revision && current.revision !== revision)) return null
  const { manifest } = current
  const open = manifest.slots.includes("page") && (manifest.api_version !== 3 || !!current.binding) &&
    host?.active.some(item => item.installation.revision === current.revision && item.installation.manifest.id === id)
  return <div data-personal-plugin={id} className="flex flex-wrap items-center gap-2 py-1 text-sm">
    <span className="wrap-anywhere"><bdi>{manifest.name}</bdi> · <bdi>{manifest.version}</bdi></span>
    {open && <Button asChild size="sm" className="max-md:min-h-11"><Link to={pagePath(id)}>{t("packages.open")}</Link></Button>}
    <Button asChild variant="outline" size="sm" className="max-md:min-h-11">
      <Link to={detailPath(id)}>{t("packages.managePersonal")}</Link>
    </Button>
  </div>
}
