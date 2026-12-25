import { useCallback, useEffect, useRef, useState } from "react"
import { PersonalPluginLinks } from "./personal-plugin-links"
import { useTranslation } from "react-i18next"
import { ErrorState } from "@/components/app"
import { Button } from "@/components/ui/button"
import { useAuthSession } from "@/features/auth/app-session"
import { requestApiJson } from "@/lib/api/base-client"
import { useApiResource } from "@/lib/app/use-api-resource"
import { isPersonalPlugin, packagesPath, type Receipt, type Session } from "./packages/api"
import { usePackageHost } from "./packages/host"
import { ServiceResult } from "./packages/service-result"

function isPersonalInstall(receipt: Receipt) {
  return receipt.action === "install" && receipt.plugin_id?.startsWith("personal.")
}

export function ReceiptResult({ receipt, id, disclosure }: {
  receipt: Receipt; id: string; disclosure?: { open: boolean; setOpen: (value: boolean) => void }
}) {
  const { t } = useTranslation()
  return <div data-package-receipt={receipt.operation_id} className="min-w-0 space-y-2">
    <div className="text-xs wrap-anywhere text-muted-foreground">{receipt.action} · {t(`packages.${receipt.status}`)} · {receipt.operation_id}</div>
    {isPersonalInstall(receipt) ? <p className="text-sm wrap-anywhere">{t("packages.personal")} · <bdi>{id}</bdi></p>
      : receipt.binding ? <ServiceResult id={id} receipt={receipt} disclosure={disclosure} /> :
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
  // An installation may have completed after the host read its catalog. Refresh
  // once per verified receipt, not on approval or on every catalog generation.
  const personal = host?.catalog.data?.installed.find(item => item.manifest.id === plugin &&
    isPersonalPlugin(item.manifest))
  const installed = verified && isPersonalInstall(verified) && verified.status === "succeeded"
  // Install binding identifies the approval, not the service invocation contract.
  const matches = installed && personal && personal.revision === verified.revision &&
    !!verified.digest && personal.digest === verified.digest
  const invoked = verified && !isPersonalInstall(verified) && verified.status === "succeeded" && verified.result != null &&
    personal && personal.revision === verified.revision && !!personal.binding && personal.binding === verified.binding &&
    (!verified.digest || personal.digest === verified.digest)
  const refreshed = useRef<string | null>(null)
  const revalidate = host?.revalidate
  useEffect(() => {
    if (!id && installed && !matches && revalidate && refreshed.current !== operation) {
      refreshed.current = operation
      revalidate()
    }
  }, [id, installed, matches, operation, revalidate])
  if (host?.catalog.error) return <ErrorState error={host.catalog.error} onRetry={host.catalog.reload} />
  if (exact.error) return <ErrorState error={exact.error} onRetry={exact.reload} />
  if (!verified || !plugin || exact.isRefreshing) return <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>
  return <>
    <ReceiptResult id={plugin} receipt={verified} disclosure={{ open, setOpen }} />
    {!id && (matches || invoked) && personal && <PersonalPluginLinks id={plugin} digest={personal.digest} revision={personal.revision} />}
  </>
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
