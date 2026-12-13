import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { ErrorState, FormSection, Notice } from "@/components/app"
import { requestApiJson } from "@/lib/api/base-client"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { normalizeAppError } from "@/lib/app/api-errors"
import { confirm } from "@/lib/app/confirm"
import { useActionScope } from "@/lib/app/use-action-scope"
import { useApiResource, invalidateApiResourceCache } from "@/lib/app/use-api-resource"
import { operationId, packagesPath, packageUrl, receiptsKey, type Receipt, type Session } from "./api"
import { usePackageHost } from "./host"
import { ServiceResult } from "./service-result"

type Pending = { id: string; operation_id: string }
function readPending(key: string): Pending | null {
  try {
    const item = JSON.parse(sessionStorage.getItem(key) ?? "null")
    if (typeof item?.id === "string" && /^[a-f0-9-]{36}$/.test(item.operation_id)) return item
  } catch { /* Browser storage may be unavailable. */ }
  return null
}

export function usePackageOperations(session: Session, scope: string) {
  const { t } = useTranslation()
  const host = usePackageHost()
  const freeze = useActionScope(scope)
  const storageKey = "ineffable.package.pending." + session.expectedSessionId
  const [pending, setPending] = useState(() => readPending(storageKey))
  const releasedKey = storageKey + ".released"
  const [released, setReleased] = useState(() => readPending(releasedKey))
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const [error, setError] = useState("")
  const [checked, setChecked] = useState<{ id: string; receipt: Receipt } | null>(null)
  function remember(value: Pending | null) {
    setPending(value)
    try {
      if (value) sessionStorage.setItem(storageKey, JSON.stringify(value))
      else sessionStorage.removeItem(storageKey)
    } catch { /* In-memory receipt lookup remains available. */ }
  }

  async function releaseWaiting() {
    if (!pending || locked.current) return
    const active = freeze()
    const accepted = await confirm({
      title: t("packages.releaseWaiting"), description: t("packages.releaseHint"),
      confirmLabel: t("packages.releaseWaiting"),
    })
    if (!accepted || !active() || locked.current) return
    setReleased(pending)
    try { sessionStorage.setItem(releasedKey, JSON.stringify(pending)) } catch { /* Retain in memory. */ }
    remember(null)
    setChecked(null)
    setError("")
    setUnconfirmed(false)
  }

  async function request(item: Pending, write?: { path: string; body: object }) {
    if (locked.current || (write && pending)) return
    locked.current = true
    setBusy(true)
    setUnconfirmed(false)
    setError("")
    setChecked(null)
    const active = freeze()
    const owns = captureAuthSession(session.accessToken, session.expectedSessionId)
    const { operation_id, id } = item
    if (write) remember(item)
    try {
      const receipt = await requestApiJson<Receipt>(
        write?.path ?? packagesPath + "/receipts/" + encodeURIComponent(operation_id),
        {
          ...session, cache: "no-store", method: write ? "POST" : "GET",
          signal: AbortSignal.timeout(60000), body: write && { ...write.body, operation_id },
        },
      )
      if (!owns()) return
      if (receipt.operation_id !== operation_id || !["succeeded", "failed", "interrupted"].includes(receipt.status)) {
        if (active() && receipt.operation_id === operation_id) setChecked({ id, receipt })
        return
      }
      remember(null)
      if (operation_id === released?.operation_id) {
        setReleased(null)
        try { sessionStorage.removeItem(releasedKey) } catch { /* Browser storage may be unavailable. */ }
      }
      if (!active()) return
      if (!write || receipt.status === "failed") setChecked({ id, receipt })
      if (receipt.status === "succeeded") return receipt
      const failure = (receipt.result as { error?: string } | null)?.error
      setError(t(receipt.status === "interrupted" ? "packages.interrupted" :
        failure === "revision_changed" ? "packages.stale" :
        failure === "startup_failed" ? "packages.startupFailed" :
        failure === "execution_failed" ? "packages.actionFailed" : "common.operationFailed"))
    } catch (cause) {
      if (!owns()) return
      const failure = normalizeAppError(cause)
      if (write && failure.status && failure.status < 500 && failure.status !== 408) remember(null)
      if (active()) {
        const missing = !write && failure.status === 404
        if (!write) setUnconfirmed(true)
        setError(missing ? t("packages.noReceipt") : failure.message)
      }
    } finally {
      locked.current = false
      if (owns()) {
        setBusy(false)
        invalidateApiResourceCache(receiptsKey(session.expectedSessionId, id), true)
        if (!write || write.path.endsWith("/invoke")) void host?.catalog.reload()
        else host?.changed()
      }
    }
  }
  return {
    busy, blocked: Boolean(pending) || busy,
    clear: useCallback(() => { setError(""); setChecked(null) }, []),
    send: (id: string, path: string, body: object) => request({ id, operation_id: operationId() }, { path, body }),
    feedback: <>
      <ErrorState error={error} title={t("common.operationFailed")} />
      {!busy && pending && <Notice tone="warning">
        <span className="wrap-anywhere">{t("packages.unknown", { operation: pending.operation_id, id: pending.id })}</span>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void request(pending)}>{t("packages.verify")}</Button>
          {unconfirmed && <Button variant="ghost" size="sm" onClick={() => void releaseWaiting()}>{t("packages.releaseWaiting")}</Button>}
        </div>
      </Notice>}
      {!pending && released && <details className="space-y-2 text-sm wrap-anywhere">
        <summary className="cursor-pointer">{t("packages.released", { id: released.id })}</summary>
        <code className="me-3 text-xs">{released.operation_id}</code>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void request(released)}>{t("packages.verify")}</Button>
      </details>}
      {checked && (checked.receipt.binding
        ? <CheckedServiceReceipt session={session} {...checked} />
        : <ReceiptResult {...checked} />)}
    </>,
  }
}

function CheckedServiceReceipt({ session, receipt, id }: { session: Session; receipt: Receipt; id: string }) {
  const history = useReceiptHistory(id, session)
  const verified = history.data?.receipts.find(item =>
    item.operation_id === receipt.operation_id && item.binding === receipt.binding &&
    item.action === receipt.action && item.revision === receipt.revision)
  return <ReceiptResult id={id} receipt={verified && !history.error ? verified : { ...receipt, result: null }} />
}

export function ReceiptResult({ receipt, id }: { receipt: Receipt; id: string }) {
  const { t } = useTranslation()
  return <div data-package-receipt={receipt.operation_id} className="min-w-0 space-y-2">
    <div className="text-xs wrap-anywhere text-muted-foreground">{receipt.action} · {t(`packages.${receipt.status}`)} · {receipt.operation_id}</div>
    {receipt.binding ? <ServiceResult id={id} receipt={receipt} /> :
      <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 text-xs wrap-anywhere whitespace-pre-wrap">{JSON.stringify(receipt.result, null, 2)}</pre>}
  </div>
}

export function useReceiptHistory(id: string, { accessToken, expectedSessionId }: Session) {
  const host = usePackageHost()
  const catalog = host?.catalog.data
  const installation = host?.active.find(item => item.installation.manifest.id === id)?.installation
  const history = useApiResource({
    cacheKey: receiptsKey(expectedSessionId, id),
    staleTime: 0,
    load: useCallback(() => requestApiJson<{ receipts: Receipt[] }>(packageUrl(id) + "/receipts",
      { accessToken, expectedSessionId, cache: "no-store" }), [accessToken, expectedSessionId, id]),
  })
  // An old receipt may still exist but its result can be withdrawn by Gateway.
  // Recheck on each catalog refresh, even when the package version is unchanged.
  const { reload } = history
  useLayoutEffect(() => {
    invalidateApiResourceCache(receiptsKey(expectedSessionId, id), true)
  }, [expectedSessionId, id, installation?.binding, installation?.revision])
  useLayoutEffect(() => {
    if (catalog && installation?.binding) void reload()
  }, [catalog, installation?.binding, reload])
  return history
}

export function PackageHistory({ id, session }: { id: string; session: Session }) {
  const history = useReceiptHistory(id, session)
  return <ReceiptHistory id={id} history={history} />
}

export function ReceiptHistory({ id, history }: { id: string; history: ReturnType<typeof useReceiptHistory> }) {
  const { t, i18n } = useTranslation()
  return <FormSection title={t("packages.history")}>
    <ErrorState error={history.error} onRetry={history.reload} />
    {history.data?.receipts.length === 0 && <p className="text-sm text-muted-foreground">{t("packages.noHistory")}</p>}
    {!history.error && history.data?.receipts.map(item => <details key={item.operation_id} className="border-b pb-2 text-sm">
      <summary className="cursor-pointer pb-2 wrap-anywhere">
        {new Date(item.created_at).toLocaleString(i18n.language)} · {item.action} · {t(`packages.${item.status}`)}
      </summary>
      <ReceiptResult id={id} receipt={item} />
    </details>)}
    <Button variant="outline" size="sm" disabled={history.isRefreshing}
      onClick={() => void history.reload()}>{t("common.refresh")}</Button>
  </FormSection>
}
