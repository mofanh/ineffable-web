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
import { format, officialCatalogKey, operationId, packagesPath, packageUrl, receiptsKey, type Receipt, type Session } from "./api"
import { usePackageHost } from "./host"
import { officialErrorKeys } from "./official-plan"
import { CurrentServiceReceipt, ReceiptResult } from "../package-receipt"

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
  const [checked, setChecked] = useState<{ id: string; receipt: Receipt; requestedAt?: number } | null>(null)
  function officialError(code: string) {
    if (code === "official_registry_changed" || code === "official_runtime_unsupported") {
      invalidateApiResourceCache(officialCatalogKey(session.expectedSessionId), true)
    }
    return officialErrorKeys.get(code)
  }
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
    const requestedAt = host?.catalog.data?.generation
    let verifiedService = false
    if (write) remember(item)
    try {
      const receipt = await requestApiJson<Receipt>(
        write ? write.path + format : packagesPath + "/receipts/" + encodeURIComponent(operation_id),
        {
          ...session, cache: "no-store", method: write ? "POST" : "GET",
          signal: AbortSignal.timeout(60000), body: write && { ...write.body, operation_id },
        },
      )
      if (!owns()) return
      verifiedService = receipt.operation_id === operation_id && receipt.status === "succeeded" && Boolean(receipt.binding)
      if (receipt.operation_id !== operation_id || !["succeeded", "failed", "interrupted"].includes(receipt.status)) {
        if (active() && receipt.operation_id === operation_id) setChecked({ id, receipt, requestedAt })
        return
      }
      remember(null)
      if (operation_id === released?.operation_id) {
        setReleased(null)
        try { sessionStorage.removeItem(releasedKey) } catch { /* Browser storage may be unavailable. */ }
      }
      if (!active()) return
      if (!write || receipt.status === "failed") setChecked({ id, receipt, requestedAt })
      if (receipt.status === "succeeded") return receipt
      const failure = (receipt.result as { error?: string } | null)?.error
      setError(t(receipt.status === "interrupted" ? "packages.interrupted" :
        failure === "document_version_conflict" ? "packages.conflict" :
        failure === "revision_changed" ? "packages.stale" :
        failure === "startup_failed" ? "packages.startupFailed" :
        failure === "execution_failed" ? "packages.actionFailed" : officialError(failure ?? "") ?? "common.operationFailed"))
    } catch (cause) {
      if (!owns()) return
      const failure = normalizeAppError(cause)
      // The Gateway only reports an explicit download failure before recording
      // the install. An unknown transport failure still requires reconciliation.
      const downloadFailed = write?.path === packagesPath + "/change" && "official" in write.body &&
        failure.status === 503 && failure.message === "official_download_failed"
      if (write && (downloadFailed || (failure.status && failure.status < 500 && failure.status !== 408))) remember(null)
      if (active()) {
        const missing = !write && failure.status === 404
        if (!write) setUnconfirmed(true)
        const official = officialError(failure.message)
        setError(missing ? t("packages.noReceipt") : failure.message === "document_version_conflict" ? t("packages.conflict") : official ? t(official) : failure.message)
      }
    } finally {
      locked.current = false
      if (owns()) {
        setBusy(false)
        invalidateApiResourceCache(receiptsKey(session.expectedSessionId, id), true)
        if (write?.path.endsWith("/change")) host?.changed()
        else if (!verifiedService) void host?.catalog.reload()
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
        ? <CurrentServiceReceipt key={checked.receipt.operation_id} session={session} operation={checked.receipt.operation_id} {...checked} />
        : <ReceiptResult {...checked} />)}
    </>,
  }
}

function useReceiptHistory(id: string, { accessToken, expectedSessionId }: Session) {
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
  const authority = installation?.binding ? catalog?.generation : undefined
  useLayoutEffect(() => {
    invalidateApiResourceCache(receiptsKey(expectedSessionId, id), true)
  }, [expectedSessionId, id, installation?.binding, installation?.revision, authority])
  // A manual refresh covers the same authority as a focus refresh. The host
  // catalog refresh drives the exact receipt and directory checks as well.
  const refresh = () => installation?.binding && host ? host.revalidate() : history.reload()
  return { ...history, refresh }
}

export function PackageHistory({ id, session }: { id: string; session: Session }) {
  const history = useReceiptHistory(id, session)
  return <ReceiptHistory key={JSON.stringify(receiptsKey(session.expectedSessionId, id))} id={id} history={history} />
}

export function ReceiptHistory({ id, history }: { id: string; history: ReturnType<typeof useReceiptHistory> }) {
  const { t, i18n } = useTranslation()
  // A fresh authorization clears all rows, including open <details>.
  // Carry only disclosure flags, bounded by the current page of operation IDs.
  const [expanded, setExpanded] = useState(new Map<string, { row?: boolean; steps?: boolean }>())
  const rows = history.data?.receipts
  function toggle(id: string, part: "row" | "steps", open: boolean) {
    setExpanded(previous => {
      if (Boolean(previous.get(id)?.[part]) === open) return previous
      const next = new Map(previous)
      const visible = new Set(rows?.map(row => row.operation_id))
      for (const key of next.keys()) if (!visible.has(key)) next.delete(key)
      next.set(id, { ...next.get(id), [part]: open })
      return next
    })
  }
  return <FormSection title={t("packages.history")}>
    <ErrorState error={history.error} onRetry={history.refresh} />
    {rows?.length === 0 && <p className="text-sm text-muted-foreground">{t("packages.noHistory")}</p>}
    {!history.error && rows?.map(item => <details key={item.operation_id} className="border-b pb-2 text-sm"
      open={expanded.get(item.operation_id)?.row ?? false}
      onToggle={event => {
        if (event.target === event.currentTarget) toggle(item.operation_id, "row", event.currentTarget.open)
      }}>
      <summary className="cursor-pointer pb-2 wrap-anywhere">
        {new Date(item.created_at).toLocaleString(i18n.language)} · {item.action} · {t(`packages.${item.status}`)}
      </summary>
      <ReceiptResult id={id} receipt={item} disclosure={{
        open: expanded.get(item.operation_id)?.steps ?? false,
        setOpen: open => toggle(item.operation_id, "steps", open),
      }} />
    </details>)}
    <Button variant="outline" size="sm" disabled={history.isRefreshing}
      data-package-history-refresh onClick={() => void history.refresh()}>{t("common.refresh")}</Button>
  </FormSection>
}
