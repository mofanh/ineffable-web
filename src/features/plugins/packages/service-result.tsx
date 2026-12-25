import { useTranslation } from "react-i18next"
import { PluginFacts } from "../plugin-details"
import { serviceOperations, type Receipt } from "./api"
import { usePackageHost } from "./host"
import { decodeServiceResult } from "./service-output"
import { conforms } from "./typed"

export function ServiceResult({ receipt, id, disclosure }: {
  receipt: Receipt
  id: string
  disclosure?: { open: boolean; setOpen: (value: boolean) => void }
}) {
  const { t, i18n } = useTranslation()
  const host = usePackageHost()
  const hidden = <p data-package-result-hidden className="text-sm text-muted-foreground">{t("packages.resultUnavailable")}</p>
  const installation = host?.active.find(item => item.installation.manifest.id === id)?.installation
  if (host?.catalog.error || !installation || !receipt.binding || installation.binding !== receipt.binding ||
    installation.revision !== receipt.revision) return hidden
  const steps = receipt.steps?.length ? <details className="text-sm" data-package-steps
    open={disclosure?.open} onToggle={event => disclosure?.setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-muted-foreground">{t("packages.callDetails")}</summary>
    <ol className="mt-2 space-y-1">
      {receipt.steps.map((step, index) => <li key={index} className="flex flex-wrap items-baseline gap-x-2 wrap-anywhere">
        <span>{step.provider} · {step.version}</span>
        <code className="text-xs">{step.operation}</code>
        <span className="text-muted-foreground">{t("packages.callLatency", { time: step.elapsed_ms })}</span>
        {!step.valid && <span className="text-destructive">{t("packages.failed")}</span>}
      </li>)}
    </ol>
  </details> : null
  if (receipt.status !== "succeeded") return steps
  const { manifest } = installation
  if (manifest.api_version === 3) {
    const schema = manifest.operations[receipt.action]?.output
    const value = receipt.result
    if (!schema || receipt.plugin_id !== id || !conforms(schema, value)) return hidden
    return <div data-package-output={receipt.action}>
      <PluginFacts rows={schema.required.map(key => [key, <span className="wrap-anywhere whitespace-pre-wrap" data-package-value={key}>{String(value[key])}</span>])} />
      {steps}
    </div>
  }
  const operation = serviceOperations(manifest).find(([key]) => key === receipt.action)?.[1]
  const result = decodeServiceResult(typeof operation?.output === "string" ? operation.output : undefined, receipt.result)
  if (!result) return hidden
  const format = (value: number) => value.toLocaleString(i18n.language)
  if (result.kind === "FileCounts") {
    const { files, bytes, empty } = result
    return <div data-package-output={result.kind}>
      <PluginFacts rows={[
        [t("packages.fileCount"), format(files)], [t("packages.totalBytes"), format(bytes)],
        [t("packages.emptyCount"), format(empty)],
      ]} />
      {steps}
    </div>
  }
  return <div data-package-output={result.kind}>
    <PluginFacts rows={[
      [t("packages.check"), t(result.has_empty ? "packages.emptyFound" : "packages.noEmpty")],
      [t("packages.emptyCount"), format(result.empty)],
    ]} />
    {steps}
  </div>
}
