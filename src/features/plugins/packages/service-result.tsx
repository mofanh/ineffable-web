import { useTranslation } from "react-i18next"
import { PluginFacts } from "../plugin-details"
import { serviceOperations, type Receipt } from "./api"
import { usePackageHost } from "./host"

const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0

export function ServiceResult({ receipt, id }: { receipt: Receipt; id: string }) {
  const { t, i18n } = useTranslation()
  const host = usePackageHost()
  const hidden = <p data-package-result-hidden className="text-sm text-muted-foreground">{t("packages.resultUnavailable")}</p>
  const installation = host?.active.find(item => item.installation.manifest.id === id)?.installation
  if (host?.catalog.error || !installation || !receipt.binding || installation.binding !== receipt.binding ||
    installation.revision !== receipt.revision) return hidden
  const steps = receipt.steps?.length ? <details className="text-sm" data-package-steps>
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
  if (!receipt.result || typeof receipt.result !== "object") return hidden
  const operation = serviceOperations(installation.manifest).find(([key]) => key === receipt.action)?.[1]
  const { files, bytes, empty, has_empty } = receipt.result as Record<string, unknown>
  const keys = Object.keys(receipt.result).length
  if (!count(empty)) return hidden
  const format = (value: number) => value.toLocaleString(i18n.language)
  if (operation?.output === "FileCounts" && keys === 3 && count(files) && count(bytes) && empty <= files) {
    return <div data-package-output={operation.output}>
      <PluginFacts rows={[
        [t("packages.fileCount"), format(files)], [t("packages.totalBytes"), format(bytes)],
        [t("packages.emptyCount"), format(empty)],
      ]} />
      {steps}
    </div>
  }
  if (operation?.output === "EmptyFileCheck" && keys === 2 && has_empty === (empty > 0)) {
    return <div data-package-output={operation.output}>
      <PluginFacts rows={[
        [t("packages.check"), t(has_empty ? "packages.emptyFound" : "packages.noEmpty")],
        [t("packages.emptyCount"), format(empty)],
      ]} />
      {steps}
    </div>
  }
  return hidden
}
