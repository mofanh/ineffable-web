import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import type { useFileAttachments } from "../model/use-file-attachments"

export function FileAttachmentUploads({ uploads }: { uploads: ReturnType<typeof useFileAttachments> }) {
  const { t } = useTranslation()
  if (!uploads.items.length) return null
  return <ul className="space-y-1" aria-label={t("fileAttachments.add")}>
    {uploads.items.map(item => <li key={item.id} className="flex flex-wrap items-center gap-2 rounded-md border px-2 py-1 text-xs">
      <span className="min-w-0 break-all font-medium">{item.file.name}</span>
      {item.error ? <span role="alert" className="text-destructive">{item.error}</span>
        : <span role="status" className="text-muted-foreground">{t("fileAttachments.uploading")}</span>}
      <div className="ms-auto flex gap-1">
        {item.error && <Button type="button" variant="ghost" size="sm" onClick={() => void uploads.retry(item)}>{t("common.retry")}</Button>}
        <Button type="button" variant="ghost" size="sm" onClick={() => uploads.remove(item.id)}>{t("fileAttachments.remove")}</Button>
      </div>
    </li>)}
  </ul>
}
