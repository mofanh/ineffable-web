import { useLayoutEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { AppPage, DataState, ErrorState, FormField, FormSection } from "@/components/app"
import { FormControl } from "@/components/app/form"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { notify } from "@/lib/app/notifications"
import { captureAuthSession } from "@/lib/api/auth-session-runtime"
import { detailPath, directoryOperations, packageUrl, type Installation, type Session } from "./api"
import { DirectoryOperations } from "./directory-operations"
import { TypedOperations } from "./typed-operations"
import { usePackageHost } from "./host"
import { PackageHistory, type usePackageOperations } from "./operations"
import { renderPackage, type PackageView } from "./sandbox"
import { ConnectionSummary } from "./connection-summary"

type Props = { session: Session; operations: ReturnType<typeof usePackageOperations> }
export function PackagePage({ id, session, operations }: Props & { id: string }) {
  const { t } = useTranslation()
  const host = usePackageHost()
  const mounted = host?.active.find(item => item.installation.manifest.id === id &&
    item.installation.manifest.slots.includes("page"))
  const module = mounted?.module
  const catalog = host?.catalog
  return <AppPage title={module?.view.title ?? mounted?.installation.manifest.name ?? t("builtin.title")}
    contentClassName="max-w-4xl" breadcrumbs={<Link to="/plugins" className="text-sm text-muted-foreground hover:underline">{t("builtin.back")}</Link>}
    actions={<Button asChild variant="outline" size="toolbar">
      <Link to={detailPath(id)}>{t("workbenchPlugins.details")}</Link>
    </Button>}>
    {operations.feedback}
    <ErrorState error={catalog?.error} onRetry={catalog?.reload} />
    {mounted?.installation.manifest.api_version === 3 && mounted.installation.binding ?
      <TypedOperations key={JSON.stringify([session.expectedSessionId, id, mounted.installation.revision, mounted.installation.binding])}
        installation={mounted.installation} session={session} operations={operations} />
      : mounted && module ? <PackageContent key={JSON.stringify([session.expectedSessionId, id,
      mounted.installation.revision, mounted.installation.digest, mounted.installation.binding])}
      installation={mounted.installation} module={module} session={session} operations={operations} />
      : mounted && module === null ? <ErrorState error={t("packages.webFailed")} onRetry={() => host?.retry(id)} />
        : <DataState state={!catalog?.data || mounted ? "loading" : "success"} empty
          emptyTitle={t("packages.unavailable")}>{null}</DataState>}
  </AppPage>
}

function PackageContent({ installation, module, session, operations }: Props & {
  installation: Installation
  module: { source: string; view: PackageView }
}) {
  const { t, i18n } = useTranslation()
  const { manifest, revision } = installation
  const [submitted, setSubmitted] = useState<{ view: PackageView | null; result: unknown }>()
  const [files, setFiles] = useState<{ name: string; size: number }[]>([])
  const [text, setText] = useState("")
  const [invalid, setInvalid] = useState(false)
  const [rendering, setRendering] = useState(false)
  const lifecycle = useRef<AbortController | null>(null)
  const view = submitted?.view ?? module.view
  const submit = view.submit
  useLayoutEffect(() => {
    const controller = new AbortController()
    lifecycle.current = controller
    return () => controller.abort()
  }, [])
  function select(list: FileList | null) {
    const next = list && list.length <= 500 ? Array.from(list, ({ name, size }) => ({ name, size })) : []
    const encoder = new TextEncoder()
    const valid = !list?.length || (next.length > 0 && !next.some(file => encoder.encode(file.name).length > 255) &&
      Number.isSafeInteger(next.reduce((sum, file) => sum + file.size, 0)) &&
      encoder.encode(JSON.stringify({ files: next })).length <= 240 * 1024)
    setInvalid(!valid)
    setFiles(valid ? next : [])
  }
  async function invoke() {
    const signal = lifecycle.current?.signal
    if (!signal || signal.aborted || !submit || invalid || operations.blocked || rendering) return
    const owns = captureAuthSession(session.accessToken, session.expectedSessionId)
    const input = submit.input === "files" ? { files } : submit.input === "text" ? { text } : {}
    setSubmitted(undefined)
    const receipt = await operations.send(manifest.id, packageUrl(manifest.id) + "/invoke", {
      revision, action: submit.action, input,
    })
    if (!receipt || signal.aborted || !owns() || receipt.binding || receipt.action !== submit.action || receipt.revision !== revision) return
    setRendering(true)
    const next = await renderPackage(module.source, installation, i18n.language, receipt.result, signal)
    if (signal.aborted || !owns()) return
    setRendering(false)
    setSubmitted({ result: receipt.result, view: next })
    if (next?.notification) notify.info({ title: manifest.name, description: next.notification })
  }
  return <div className="max-w-2xl space-y-6" data-package-page={manifest.id} data-package-revision={revision}>
    {view.body && <p className="text-sm wrap-anywhere whitespace-pre-line">{view.body}</p>}
    <ConnectionSummary installation={installation} session={session} />
    {directoryOperations(installation).length > 0 &&
      <DirectoryOperations installation={installation} session={session} operations={operations} />}
    {submit && <form className="space-y-4" onSubmit={event => { event.preventDefault(); void invoke() }}>
      {submit.input === "files" && <FormField label={t("packages.files")}
        description={t("packages.metadata")} error={invalid ? t("packages.invalidFiles") : undefined}>
        <FormControl><Input type="file" multiple disabled={operations.blocked || rendering}
          onChange={event => select(event.target.files)} /></FormControl>
      </FormField>}
      {submit.input === "text" && <FormField label={t("packages.input")}>
        <FormControl><Textarea maxLength={8192} disabled={operations.blocked || rendering}
          value={text} onChange={event => setText(event.target.value)} /></FormControl>
      </FormField>}
      <Button type="submit" disabled={operations.blocked || invalid || rendering || (submit.input === "files" && !files.length)}>
        {submit.label}
      </Button>
    </form>}
    {submitted && <FormSection title={t("packages.result")}>
      {!submitted.view && <ErrorState error={t("packages.presentationFailed")} />}
      <pre data-package-result className="max-h-80 overflow-auto rounded-lg bg-muted p-3 text-sm wrap-anywhere whitespace-pre-wrap">
        {JSON.stringify(submitted.result, null, 2)}
      </pre>
    </FormSection>}
    <PackageHistory id={manifest.id} session={session} />
  </div>
}
