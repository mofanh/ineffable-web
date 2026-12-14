import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"
import { Check, Cable, MessageCircle, Send } from "lucide-react"
import { Notice } from "@/components/app"
import { Button } from "@/components/ui/button"
import { usePackageHost } from "@/features/plugins/packages/host"
import { detailPath, officialDetailPath } from "@/features/plugins/packages/api"
import { botPlatforms, feishuPackage, imPackage, onebotPackage, qqPackage, type ChannelAdapter } from "./adapters"

export function PlatformChoice({ platform, adapters, choose }: {
  platform: string
  adapters: Map<string, ChannelAdapter>
  choose: (platform: string) => void
}) {
  const { t } = useTranslation()
  return <div className="space-y-3">
    {botPlatforms.map(id => {
      const Icon = id === qqPackage ? MessageCircle : id === feishuPackage ? Send : Cable
      const name = id === qqPackage ? t("channels.qq") : id === feishuPackage ? t("bots.feishu") : t("channels.onebot")
      return <button key={id} type="button" data-bot-platform={id} aria-pressed={id === platform} onClick={() => choose(id)}
        className="flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-start text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:bg-muted/50">
        <Icon className="size-5 shrink-0" aria-hidden />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="font-medium">{name}</span>
          <span className="text-[13px] text-muted-foreground">{t(!adapters.has(id) ? "bots.pluginRequired"
            : id === onebotPackage ? "bots.reverse" : adapters.get(id)?.platformSetup ? "bots.methods" : "bots.webhook")}</span>
        </span>
        {platform === id && <Check className="size-4 shrink-0" aria-hidden />}
      </button>
    })}
    {!adapters.has(platform) && <PlatformInstall platform={platform} />}
  </div>
}

function PlatformInstall({ platform }: { platform: string }) {
  const { t } = useTranslation()
  const host = usePackageHost()
  const catalog = host?.catalog.data
  if (!catalog || host.catalog.error) return <Notice tone="warning">{t("packages.stale")}</Notice>
  const base = catalog.installed.find(row => row.manifest.id === imPackage)
  const adapter = catalog.installed.find(row => row.manifest.id === platform)
  // The official plan already includes a missing IM dependency. Approved
  // releases for members each require their own explicit confirmation.
  const needBase = base ? !base.approved || !base.enabled || !base.active ||
    !host.active.some(row => row.installation.manifest.id === imPackage && row.module)
    : !catalog.admin || !!adapter
  const id = needBase ? imPackage : platform
  const current = needBase ? base : adapter
  if (!current && !catalog.admin && !catalog.available.some(row => row.approved && row.manifest.id === id)) {
    return <Notice tone="warning">{t("bots.requestApproval", { id })}</Notice>
  }
  const path = (!current && catalog.admin ? officialDetailPath : detailPath)(id)
  return <Notice>
    <p>{t(current ? "bots.enablePlugin" : needBase ? "bots.installBase" : "bots.installPlugin", { id })}</p>
    <Button asChild className="mt-3 max-md:min-h-11" variant="outline" size="sm">
      <Link to={path + "&botPlatform=" + encodeURIComponent(platform)}>{t(current ? "channels.viewPlugin" : "bots.review")}</Link>
    </Button>
  </Notice>
}
