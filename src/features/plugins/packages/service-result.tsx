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
  if (receipt.status !== "succeeded") return null
  if (!installation || !receipt.binding || installation.binding !== receipt.binding ||
    installation.revision !== receipt.revision || !receipt.result || typeof receipt.result !== "object") return hidden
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
    </div>
  }
  if (operation?.output === "EmptyFileCheck" && keys === 2 && has_empty === (empty > 0)) {
    return <div data-package-output={operation.output}>
      <PluginFacts rows={[
        [t("packages.check"), t(has_empty ? "packages.emptyFound" : "packages.noEmpty")],
        [t("packages.emptyCount"), format(empty)],
      ]} />
    </div>
  }
  return hidden
}
