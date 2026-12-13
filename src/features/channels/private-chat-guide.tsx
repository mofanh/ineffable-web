import { useTranslation } from "react-i18next"
import { Notice } from "@/components/app"
import { usePackageHost } from "@/features/plugins/packages/host"
import { isUpgrade } from "@/features/plugins/packages/version"
import type { ChannelConnection } from "./api"

const transportHints = {
  qqbot: "channels.guide.qq",
  lark: "channels.guide.lark",
  onebot_v11: "channels.guide.onebot",
}

export function PrivateChatGuide({ connection }: { connection: ChannelConnection }) {
  const host = usePackageHost()
  const profile = connection.adapter_profile
  const { t } = useTranslation()
  if (!profile) return null
  const im = host?.active.find(row => row.installation.manifest.id === "ineffable.im")?.installation.manifest
  const adapter = host?.active.find(({ installation }) => installation.manifest.id === connection.protocol &&
    installation.revision === connection.package_revision)?.installation.manifest
  if (!connection.adapter_active || !adapter || !im) return null
  if (!im.actions.includes("parse_command") || isUpgrade("1.1.0", im.version) ||
    !adapter.actions.includes("render_attachment")) {
    return <Notice>{t("channels.guide.upgrade")}</Notice>
  }
  return <details className="text-sm wrap-anywhere">
    <summary className="cursor-pointer py-2 font-medium max-md:min-h-11">{t("channels.guide.title")}</summary>
    <div className="space-y-3 text-[13px] leading-5 text-muted-foreground">
      <p>{t("channels.guide.scope")}</p>
      <div className="space-y-1">
        <p className="font-medium text-foreground">{t("channels.guide.files")}</p>
        <p>{t("channels.guide.receive")}</p>
        <p>{t("channels.guide.send")}</p>
        <p>{t(transportHints[profile])}</p>
      </div>
      <div className="space-y-1">
        <p className="font-medium text-foreground">{t("channels.guide.approvals")}</p>
        <p>{t("channels.guide.review")}</p>
        <ul className="space-y-1">
          {(["pending", "approve", "deny", "answer"] as const).map(command => (
            <li key={command} className="flex flex-wrap items-center justify-between gap-x-3">
              <code className="text-foreground">{t(`channels.guide.${command}Command`)}</code>
              <span>{t(`channels.guide.${command}`)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  </details>
}
