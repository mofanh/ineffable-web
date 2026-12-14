import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { encode } from "uqr"
import { Copy, ExternalLink, LoaderCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ErrorState } from "@/components/app"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { notify } from "@/lib/app/notifications"
import { copyTextToClipboard } from "@/lib/app/clipboard"
import type { AutomationRuntimeConfig } from "@/lib/api/api-client"
import { cancelProvision, pollProvision, startProvision, type ChannelConnection, type ChannelSession, type ProvisionNotice } from "./api"
import { channelSaveOutcomeUncertain, normalizeChannelError } from "./errors"
import { feishuPackage, qqPackage } from "./adapters"

export function platformUrl(platform: string, value?: string | null) {
  if (!value || !URL.canParse(value)) return
  const url = new URL(value)
  if (url.username || url.password || url.port || url.protocol !== "https:") return
  if (platform === qqPackage && url.hostname === "q.qq.com" && url.pathname === "/qqbot/openclaw/connect.html") return url.href
  if (platform === feishuPackage && url.hostname === "open.feishu.cn" &&
    (url.pathname === "/page/launcher" || /^\/app\/cli_[\w-]+(?:\/auth)?$/.test(url.pathname))) return url.href
}

type Attempt = {
  controller: AbortController
  timer?: number
  cancel?: () => void
}
type Scan = { waiting: true; notice?: ProvisionNotice; retrying?: boolean } | { waiting: false; error: string }

// A provision can create a bot, so it starts only from a click. A late start
// still needs its original session to discard the platform ticket.
export function useProvision(session: ChannelSession, onCreated: (row: ChannelConnection) => void, onUncertain: () => void) {
  const { t } = useTranslation()
  const [state, setState] = useState<Scan>()
  const active = useRef<Attempt | null>(null)
  function stop() {
    const attempt = active.current
    if (!attempt) return
    active.current = null
    window.clearTimeout(attempt.timer)
    attempt.controller.abort()
    attempt.cancel?.()
  }
  useLayoutEffect(() => stop, [])

  async function start(platform: string, revision: string, name: string, config: AutomationRuntimeConfig) {
    stop()
    const attempt: Attempt = { controller: new AbortController() }
    const { signal } = attempt.controller
    active.current = attempt
    setState({ waiting: true })
    const failed = (error: string) => {
      if (signal.aborted) return
      stop()
      setState({ waiting: false, error })
    }
    try {
      const notice = await startProvision(session, platform, revision, name, config)
      if (!notice?.id) { failed(t("bots.scanFailed")); return }
      const owns = captureAuthSession(session.accessToken, session.expectedSessionId)
      const warn = () => {
        if (owns()) notify.error({ title: t("bots.cancellationUnknown") })
      }
      const cancel = () => {
        void cancelProvision(session, notice.id).then(result => {
          if (!result.cancelled) warn()
        }, warn)
      }
      if (signal.aborted) { cancel(); return }
      attempt.cancel = cancel
      const url = platformUrl(platform, notice.url)
      if (!url || !Number.isFinite(notice.interval_seconds) ||
        !Number.isFinite(notice.expires_in_seconds) || notice.expires_in_seconds <= 0) {
        failed(t("bots.scanFailed"))
        return
      }
      const verifiedNotice = { ...notice, url }
      const deadline = Date.now() + notice.expires_in_seconds * 1000
      let retries = 0
      let expires = deadline
      const schedule = (interval = notice.interval_seconds) => {
        attempt.timer = window.setTimeout(poll, Math.min(expires - Date.now(), Math.max(1, interval) * 1000))
      }
      setState({ waiting: true, notice: verifiedNotice })
      async function poll() {
        if (signal.aborted) return
        if (Date.now() >= expires) {
          attempt.cancel = undefined
          if (retries || expires > deadline) {
            stop()
            setState(undefined)
            onUncertain()
          } else failed(t("bots.expired"))
          return
        }
        try {
          const result = await pollProvision(session, notice.id, AbortSignal.any([signal, AbortSignal.timeout(30000)]))
          if (signal.aborted) return
          if (result.status === "pending") {
            if (retries) setState({ waiting: true, notice: verifiedNotice })
            retries = 0
            if (result.redeeming) expires = deadline + 90_000
            schedule(Number.isFinite(result.interval_seconds) ? result.interval_seconds : notice.interval_seconds)
            return
          }
          attempt.cancel = undefined
          if (result.status === "created") {
            active.current = null
            setState(undefined)
            if (result.connection) onCreated(result.connection)
            else onUncertain()
            return
          }
          failed(t(result.status === "denied" ? "bots.denied" : result.status === "expired" ? "bots.expired" : "bots.scanFailed"))
        } catch (error) {
          if (signal.aborted) return
          const failure = normalizeChannelError(error)
          // Poll the same ticket after an ambiguous response. Never start a second registration.
          if (channelSaveOutcomeUncertain(failure.status) || failure.status === 429) {
            expires = deadline + 90_000
            setState({ waiting: true, notice: verifiedNotice, retrying: true })
            schedule(Math.max(notice.interval_seconds, 2 ** Math.min(retries++, 4)))
            return
          }
          failed(failure.message)
        }
      }
      schedule()
    } catch (error) {
      failed(normalizeChannelError(error).message)
    }
  }
  function clear() { stop(); setState(undefined) }
  return { state, start, clear }
}

function QrCode({ url }: { url: string }) {
  const { t } = useTranslation()
  const image = useMemo(() => {
    try {
      const { data, size } = encode(url, { border: 4 })
      const path = data.flatMap((row, y) => row.map((black, x) => black ? `M${x} ${y}h1v1h-1z` : "")).join("")
      return { size, path }
    } catch { return null }
  }, [url])
  if (!image) return <ErrorState error={t("bots.qrFailed")} />
  return <svg role="img" aria-label={t("bots.qr")} viewBox={`0 0 ${image.size} ${image.size}`}
    className="size-52 max-w-full rounded-md border" shapeRendering="crispEdges">
    <rect width="100%" height="100%" fill="white" />
    <path d={image.path} fill="black" />
  </svg>
}

export function ScanView({ platform, state }: { platform: string; state: Scan }) {
  const { t } = useTranslation()
  if (!state.waiting) return <ErrorState error={state.error} />
  const { notice } = state
  return <div className="flex flex-col items-center gap-3 text-center text-sm">
    {notice && <>
      <QrCode url={notice.url} />
      {notice.code && <code className="font-medium tracking-wide wrap-anywhere">{notice.code}</code>}
      <p>{t(platform === qqPackage ? "bots.scanQQ" : "bots.scanFeishu")}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button asChild variant="outline" size="sm" className="max-md:min-h-11">
          <a href={notice.url} target="_blank" rel="noopener noreferrer"><ExternalLink />{t("bots.open")}</a>
        </Button>
        <Button type="button" variant="outline" size="sm" className="max-md:min-h-11"
          onClick={() => void copyTextToClipboard(notice.url)}><Copy />{t("bots.copy")}</Button>
      </div>
    </>}
    <p role="status" className="flex items-center gap-2 text-muted-foreground">
      <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden />
      {t(state.retrying ? "bots.retrying" : notice ? "bots.waiting" : "bots.requesting")}
    </p>
  </div>
}
