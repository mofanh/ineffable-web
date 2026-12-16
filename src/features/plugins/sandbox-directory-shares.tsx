import { useCallback, useState } from "react"
import { ChevronDown, Folder } from "lucide-react"
import { useTranslation } from "react-i18next"
import { DataState } from "@/components/app"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { confirm } from "@/lib/app/confirm"
import { notify } from "@/lib/app/notifications"
import { useActionScope } from "@/lib/app/use-action-scope"
import { useApiResource } from "@/lib/app/use-api-resource"

type Directory = { name: string; read_only: boolean; enabled: boolean }
type Shares = { directories: Directory[]; revision: string }

export function SandboxDirectoryShares({ token, session, environment, machine, onChange }: {
  token: string
  session: string
  environment: string
  machine: string
  onChange(): Promise<void>
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const capture = useActionScope(JSON.stringify([session, environment]))
  const path = `/gateway/v1/sandbox/environments/${encodeURIComponent(environment)}/directory-shares`
  const shares = useApiResource({
    enabled: open,
    load: useCallback(() => requestApiJson<Shares>(path, {
      accessToken: token, expectedSessionId: session,
    }), [path, session, token]),
  })

  async function change(item: Directory) {
    if (saving || !shares.data?.revision || shares.error || shares.isRefreshing) return
    const ownsSession = captureAuthSession(token, session)
    const ownsPage = capture()
    const action = t(item.enabled ? "builtin.disconnectFolder" : "builtin.connectFolder")
    setSaving(true)
    try {
      if (!await confirm({
        title: `${action} · ${item.name}`,
        description: t(item.enabled ? "builtin.confirmDisconnect" : "builtin.confirmConnect", {
          machine, name: item.name, mode: t(item.read_only ? "builtin.shareRead" : "builtin.shareWrite"),
        }),
        confirmLabel: action, variant: "destructive",
      }) || !ownsSession() || !ownsPage()) return
      const saved = await requestApiJson<Shares>(path, {
        method: "PUT", accessToken: token, expectedSessionId: session,
        body: { name: item.name, enabled: !item.enabled, revision: shares.data.revision },
      })
      if (!ownsSession() || !ownsPage()) return
      if (!saved.directories.some(row => row.name === item.name && row.enabled === !item.enabled &&
        row.read_only === item.read_only)) throw new Error(t("builtin.shareUnconfirmed"))
      shares.setData(saved)
      notify.success({ title: t("builtin.shareSaved") })
      await onChange()
    } catch (error) {
      if (ownsSession() && ownsPage()) {
        notify.error({ title: t("builtin.shareUnconfirmed"), description: normalizeAppError(error).message })
        void shares.reload()
      }
    } finally {
      if (ownsPage()) setSaving(false)
    }
  }

  return <Collapsible open={open} onOpenChange={setOpen} disabled={saving}>
    <CollapsibleTrigger asChild>
      <Button type="button" variant="outline" className="max-md:min-h-11">
        {t("builtin.sharedFolders")}<ChevronDown className={open ? "rotate-180" : ""} />
      </Button>
    </CollapsibleTrigger>
    <CollapsibleContent className="pt-3">
      <DataState state={shares.state} error={shares.error} onRetry={shares.reload}>
        {!shares.data?.directories.length
          ? <p className="text-sm text-muted-foreground">{t("builtin.noSharedFolders")}</p>
          : <div className="divide-y border-y text-sm">
            {shares.data.directories.map(item => <div key={item.name} className="flex items-center gap-2 py-2">
              <Folder className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 wrap-anywhere">{item.name}</span>
              <span className="text-muted-foreground">{t(item.read_only ? "builtin.shareRead" : "builtin.shareWrite")}</span>
              <Button type="button" size="sm" variant="outline" disabled={saving || !!shares.error || shares.isRefreshing}
                onClick={() => void change(item)}>{t(item.enabled ? "builtin.disconnectFolder" : "builtin.connectFolder")}</Button>
            </div>)}
          </div>}
      </DataState>
    </CollapsibleContent>
  </Collapsible>
}
