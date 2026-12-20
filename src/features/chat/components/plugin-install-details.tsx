import { useTranslation } from "react-i18next"
import { OpenResource } from "@/app/dsh/resource-actions"
import { documentTarget } from "@/app/dsh/resource-address"
import { PackagePermissions } from "@/features/plugins/packages/permissions"
import type { PersonalPluginInstall } from "../model/personal-plugin-install"

export function PluginInstallDetails({ install }: { install: PersonalPluginInstall }) {
  const { t } = useTranslation()
  const { source, previousVersion, permissions, previousPermissions } = install
  const added = permissions.filter(key => !previousPermissions.includes(key))
  return <div data-plugin-install={install.id} className="min-w-0 space-y-2 text-sm wrap-anywhere">
    <p className="font-medium">{t("packages.personal")} · <bdi>{install.name}</bdi></p>
    <p className="text-xs text-muted-foreground"><bdi>{install.id}</bdi></p>
    {install.description && <p dir="auto">{install.description}</p>}
    <p>{t("packages.personalScope")} <bdi className="font-medium">{install.account}</bdi></p>
    <p className="text-xs text-muted-foreground">{t("packages.personalSource")} · {t("packages.publisher")} <bdi>{install.publisher}</bdi></p>
    <p className="font-mono">{previousVersion && <><bdi>{previousVersion}</bdi> → </>}<bdi>{install.version}</bdi></p>
    <dl className="space-y-1 rounded-md bg-muted px-3 py-2 text-xs">
      {previousVersion && <>
        <dt className="text-muted-foreground">{t("packages.previousPermissions")}</dt>
        <dd><PackagePermissions permissions={previousPermissions} /></dd>
      </>}
      <dt className="text-muted-foreground">{t("packages.permissions")}</dt>
      <dd><PackagePermissions permissions={permissions} /></dd>
      <dt className="text-muted-foreground">{t("packages.dependencies")}</dt>
      <dd>{install.dependencies.join(", ") || t("packages.noDependencies")}</dd>
      {previousVersion && added.length > 0 && <dd className="font-medium text-amber-700 dark:text-amber-400">
        {t("packages.newPermissions", { names: added.join(", ") })}
      </dd>}
    </dl>
    <OpenResource className="min-h-9 max-w-full text-left underline underline-offset-4 max-md:min-h-11" target={documentTarget(source)}>
      {t("packages.viewDraft")} · <code className="text-xs">{source.versionId}</code>
    </OpenResource>
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer">{t("packages.digest")}</summary>
      <p>{install.id} · <code>{install.digest}</code></p>
      <p>{install.sourceId} · <code>{install.sourceDigest}</code></p>
    </details>
    <p className="text-xs">{install.authorTests ? t("packages.authorTests", install.authorTests) : t("packages.noAuthorTests")}</p>
    <p className="text-xs text-muted-foreground">{t("packages.preflightOnly")}</p>
  </div>
}
