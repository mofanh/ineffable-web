import { useState, type ReactNode } from "react"
import { Bot } from "lucide-react"
import { feishuPackage, imPackage, onebotPackage, qqPackage } from "./adapters"
import feishu from "./logos/feishu.svg?inline"
import im from "./logos/im.svg?inline"
import onebot from "./logos/onebot.svg?inline"
import qq from "./logos/qq.svg?inline"

// Use the same host-owned artwork before and after installation, even offline.
// A package name, transport or URL supplied by an extension cannot select a logo.
const logos = new Map([
  [feishuPackage, feishu],
  [imPackage, im],
  [onebotPackage, onebot],
  [qqPackage, qq],
])

export function BotLogo({ id, fallback = null }: { id: string; fallback?: ReactNode }) {
  const [failed, setFailed] = useState<string>()
  const src = logos.get(id)
  if (!src) return fallback
  if (src === failed) return fallback ?? <Bot aria-hidden="true" className="size-[22px] shrink-0" />
  // The original Feishu canvas includes extra whitespace around the bird.
  return <img data-bot-logo={id} src={src} alt="" aria-hidden="true" draggable={false}
    onError={() => setFailed(src)}
    className={id === feishuPackage ? "size-[22px] shrink-0 scale-[1.36]" : "size-[22px] shrink-0"} />
}
