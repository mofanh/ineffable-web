import { useTranslation } from "react-i18next"
import type { ChannelConnection } from "./api"

const transportHints = {
  qqbot: "channels.guide.qq",
  lark: "channels.guide.lark",
  onebot_v11: "channels.guide.onebot",
}

export function PrivateChatGuide({ profile }: { profile: ChannelConnection["adapter_profile"] }) {
  const { t } = useTranslation()
  if (!profile) return null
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
