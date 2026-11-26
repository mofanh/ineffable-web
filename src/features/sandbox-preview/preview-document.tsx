import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { ExternalLinkIcon, RotateCwIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ErrorState } from "@/components/app/error-state"
import { useAuthSession } from "@/features/auth/app-session"
import { getSessionAccessToken } from "@/lib/api/auth-session-runtime"
import { normalizeAppError, type AppError } from "@/lib/app/api-errors"
import { sandboxPreviewLaunchPath } from "@/lib/app/sandbox-preview"
import { createSandboxPreviewLauncher } from "./api/sandbox-preview-api"

export function PreviewDocument({ exposure }: { exposure: string }) {
  const { t } = useTranslation()
  const { currentSessionId, status } = useAuthSession()
  const [launch] = useState(createSandboxPreviewLauncher)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ owner: string; url?: string; error?: AppError } | null>(null)
  const owner = JSON.stringify([currentSessionId, exposure, attempt])
  useEffect(() => {
    const accessToken = getSessionAccessToken(currentSessionId)
    if (status !== "authenticated" || !accessToken) return
    let live = true
    void launch(accessToken, exposure).then(
      ticket => { if (live) setResult({ owner, url: ticket.launch_url }) },
      cause => { if (live) setResult({ owner, error: normalizeAppError(cause) }) },
    )
    return () => { live = false }
  }, [status, currentSessionId, exposure, owner, launch])
  const current = result?.owner === owner ? result : null
  const mixedContent = current?.url && window.location.protocol === "https:" && new URL(current.url).protocol === "http:"
  const refresh = () => setAttempt(value => value + 1)
  return <section className="flex h-full min-h-0 flex-col" aria-label={t("sandboxPreview.card.title")}>
    <div className="flex shrink-0 items-center justify-end gap-1 border-b px-2 py-1">
      <Button onClick={refresh} variant="ghost" size="icon-sm" aria-label={t("common.refresh")}><RotateCwIcon /></Button>
      <Button variant="ghost" size="sm" asChild><a href={sandboxPreviewLaunchPath(exposure)} target="_blank" rel="noopener noreferrer"><ExternalLinkIcon />{t("sandboxPreview.launch.openWindow")}</a></Button>
    </div>
    {mixedContent ? <p role="status" className="p-4 text-sm">{t("sandboxPreview.launch.mixedContent")}</p> : current?.url ? <iframe key={attempt} title={t("sandboxPreview.card.title")} src={current.url}
      className="min-h-0 w-full flex-1 border-0" sandbox="allow-forms allow-scripts allow-same-origin" referrerPolicy="no-referrer" /> :
      current?.error ? <ErrorState error={current.error} onRetry={refresh} className="p-4" /> :
      <p role="status" className="p-4 text-sm">{t("common.loading")}</p>}
  </section>
}
