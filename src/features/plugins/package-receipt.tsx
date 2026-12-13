import { useCallback, useState } from "react"
import { useTranslation } from "react-i18next"
import { ErrorState } from "@/components/app"
import { Button } from "@/components/ui/button"
import { useAuthSession } from "@/features/auth/app-session"
import { requestApiJson } from "@/lib/api/base-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { packagesPath, type Receipt, type Session } from "./packages/api"
import { usePackageHost } from "./packages/host"
import { ServiceResult } from "./packages/service-result"

export function ReceiptResult({ receipt, id, disclosure }: {
  receipt: Receipt; id: string; disclosure?: { open: boolean; setOpen: (value: boolean) => void }
}) {
  const { t } = useTranslation()
  return <div data-package-receipt={receipt.operation_id} className="min-w-0 space-y-2">
    <div className="text-xs wrap-anywhere text-muted-foreground">{receipt.action} · {t(`packages.${receipt.status}`)} · {receipt.operation_id}</div>
    {receipt.binding ? <ServiceResult id={id} receipt={receipt} disclosure={disclosure} /> :
      <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 text-xs wrap-anywhere whitespace-pre-wrap">{JSON.stringify(receipt.result, null, 2)}</pre>}
  </div>
}

// The receipt may be older than every row in the history window, even when
// another tab submitted those operations while the POST was in flight.
// The optional first value must come directly from Gateway, never the transcript.
export function CurrentServiceReceipt({ session, operation, receipt, id, requestedAt }: {
  session: Session; operation: string; receipt?: Receipt; id?: string; requestedAt?: number
}) {
  const { t } = useTranslation()
  const host = usePackageHost()
  const { accessToken, expectedSessionId } = session
  const generation = host?.catalog.data?.generation
  const [open, setOpen] = useState(false)
  const seed = generation !== undefined && generation === requestedAt ? receipt : undefined
  // A new generation replaces the uncached load function, retiring the old
  // in-flight read. Check its tag at render too, before effects can run.
  const exact = useApiResource({
    enabled: generation !== undefined && !host?.catalog.error && !seed,
    load: useCallback(async () => {
      const next = await requestApiJson<Receipt>(packagesPath + "/receipts/" + encodeURIComponent(operation),
        { accessToken, expectedSessionId, cache: "no-store" })
      if (next.operation_id !== operation || !next.binding || !next.revision || !next.plugin_id ||
        (id && next.plugin_id !== id) || (receipt && (next.action !== receipt.action ||
          next.revision !== receipt.revision || next.binding !== receipt.binding))) throw new TypeError()
      return { receipt: next, generation }
    }, [accessToken, expectedSessionId, operation, receipt, id, generation]),
  })
  const verified = seed ?? (exact.data?.generation === generation ? exact.data?.receipt : undefined)
  const plugin = id ?? verified?.plugin_id
  if (host?.catalog.error) return <ErrorState error={host.catalog.error} onRetry={host.catalog.reload} />
  if (exact.error) return <ErrorState error={exact.error} onRetry={exact.reload} />
  if (!verified || !plugin || exact.isRefreshing) return <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>
  return <ReceiptResult id={plugin} receipt={verified} disclosure={{ open, setOpen }} />
}

const packageReceipt = /^package-receipt:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

export function PackageReceiptAction({ identity }: { identity: string }) {
  const operation = packageReceipt.exec(identity)?.[1]
  return operation ? <AuthenticatedAction operation={operation} /> : null
}

function AuthenticatedAction({ operation }: { operation: string }) {
  const { currentSessionId, accessToken } = useAuthSession()
  if (!currentSessionId || !accessToken) return null
  return <ReceiptToggle key={JSON.stringify([currentSessionId, operation])}
    operation={operation} session={{ expectedSessionId: currentSessionId, accessToken }} />
}

function ReceiptToggle({ operation, session }: { operation: string; session: Session }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return <div className="mt-2 space-y-2" data-package-tool-receipt={operation}>
    <Button type="button" variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
      {t(open ? "packages.collapseReceipt" : "packages.verify")}
    </Button>
    {open && <CurrentServiceReceipt session={session} operation={operation} />}
  </div>
}
