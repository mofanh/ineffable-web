import type { ReactNode } from "react"
import { RefreshCwIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { FileTypeIcon, IconFolderCloseRegular, IconFolderOpenRegular } from "@/app/dsh/document-primitives.js"
import styles from "./file-browser.module.css"

export function FileEntryIcon({ name, directory, expanded }: {
  name: string
  directory?: boolean
  expanded?: boolean
}) {
  if (!directory) return <FileTypeIcon path={name} size={16} className="shrink-0" aria-hidden="true" />
  const FolderIcon = expanded ? IconFolderOpenRegular : IconFolderCloseRegular
  return <FolderIcon size={16} className={styles.icon} aria-hidden="true" />
}

export function FileRefreshButton({ onRefresh, disabled }: { onRefresh(): void; disabled?: boolean }) {
  const { t } = useTranslation()
  const label = t("common.refresh")
  return <button type="button" className={styles.toolbarButton} onClick={onRefresh} disabled={disabled}
    aria-label={label} title={label}>
    <RefreshCwIcon size={15} aria-hidden="true" />
  </button>
}

export function FileBrowserMessage({ children, error, onRetry }: {
  children: ReactNode
  error?: boolean
  onRetry?: () => void
}) {
  const { t } = useTranslation()
  return <div className={styles.message}>
    <p role={error ? "alert" : "status"} className={error ? "text-destructive" : undefined}>{children}</p>
    {onRetry && <button type="button" className="mt-1 underline underline-offset-2" onClick={onRetry}>{t("common.retry")}</button>}
  </div>
}
