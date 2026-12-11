import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { useAuthSession } from "@/features/auth/app-session"
import { normalizeAppError } from "@/lib/app/api-errors"
import { readPinnedWorkspaceBytes } from "../api/workspace-version-document"
import { readOfficePreview, type OfficePreviewFormat, type OfficeSection } from "../model/office-preview"

type Preview = { kind: "pdf"; address: string } | { kind: "office"; sections: OfficeSection[]; truncated: boolean } | { kind: "error" }
const officeInputLimit = 16 * 1024 * 1024

export function WorkspaceOfficePreview({ workspaceId, objectId, versionId, label, format, size, onReadError }: {
  workspaceId: string
  objectId: string
  versionId: string
  label: string
  format: OfficePreviewFormat | "pdf"
  size: number
  onReadError(error: unknown, versionId: string): void
}) {
  const { accessToken, currentSessionId } = useAuthSession()
  return <FilePreview key={`${currentSessionId}/${workspaceId}/${objectId}/${versionId}`}
    accessToken={accessToken} format={format} label={label} objectId={objectId} workspaceId={workspaceId}
    versionId={versionId} size={size} onReadError={onReadError} />
}

function FilePreview({ accessToken, format, label, objectId, versionId, workspaceId, size, onReadError }: {
  accessToken: string | null
  format: OfficePreviewFormat | "pdf"
  label: string
  objectId: string
  versionId: string
  workspaceId: string
  size: number
  onReadError(error: unknown, versionId: string): void
}) {
  const { t } = useTranslation()
  const [data, setData] = useState<Preview>()
  useEffect(() => {
    if (!accessToken || size > officeInputLimit) return
    const controller = new AbortController()
    let address = ""
    void readPinnedWorkspaceBytes(accessToken, { workspaceId, objectId, versionId, label }, controller.signal).then(async blob => {
      controller.signal.throwIfAborted()
      if (blob.size > officeInputLimit) throw new Error("Document preview size limit exceeded")
      if (format === "pdf") {
        if (await blob.slice(0, 5).text() !== "%PDF-") throw new Error("Invalid PDF file")
        controller.signal.throwIfAborted()
        address = URL.createObjectURL(blob.slice(0, blob.size, "application/pdf"))
        setData({ kind: "pdf", address })
      } else {
        const result = await readOfficePreview(format, blob, controller.signal)
        if (!controller.signal.aborted) setData({ kind: "office", ...result })
      }
    }).catch(error => {
      if (controller.signal.aborted) return
      const status = normalizeAppError(error).status
      if (status && [401, 403, 404, 410].includes(status)) onReadError(error, versionId)
      else setData({ kind: "error" })
    })
    return () => {
      controller.abort()
      if (address) URL.revokeObjectURL(address)
    }
  }, [accessToken, format, label, objectId, onReadError, size, versionId, workspaceId])

  if (!accessToken || size > officeInputLimit || data?.kind === "error") {
    return <p role="status" className="p-4 text-sm text-muted-foreground">{t("fileReferences.previewUnavailable")}</p>
  }
  if (!data) return <p role="status" className="p-4 text-sm text-muted-foreground">{t("workspace.preview.loadingFile")}</p>
  // The authenticated bytes are served to the browser's PDF viewer with a fixed MIME type.
  if (data.kind === "pdf") return <iframe title={label} src={data.address} referrerPolicy="no-referrer" className="h-[75vh] min-h-[480px] w-full bg-background" />
  return <div className="space-y-6 p-4 text-sm" data-office-preview={format}>
    {data.truncated && <p role="status" className="text-xs text-muted-foreground">{t("officePreview.truncated")}</p>}
    {data.sections.map((section, index) => <section key={index} className="space-y-2">
      {format !== "docx" && <h3 className="font-medium">{section.label || t(format === "xlsx" ? "officePreview.sheet" : "officePreview.slide", { number: index + 1 })}</h3>}
      {section.paragraphs?.map((text, number) => <p key={number} className="whitespace-pre-wrap break-words">{text}</p>)}
      {section.sheet && <div className="overflow-x-auto rounded-md border">
        <table className="min-w-full border-collapse tabular-nums">
          <thead><tr><td className="bg-muted/25" />{section.sheet.columns.map(column => <th scope="col" key={column} className="border bg-muted/25 px-2 py-1 font-normal text-muted-foreground">{column}</th>)}</tr></thead>
          <tbody>{section.sheet.rows.map((row, index) => <tr key={index}>
            <th scope="row" className="border bg-muted/25 px-2 py-1 text-right font-normal text-muted-foreground">{row.number}</th>
            {section.sheet?.columns.map(column => <td key={column} className="max-w-80 whitespace-pre-wrap break-words border px-2 py-1">{row.values[column]}</td>)}
          </tr>)}</tbody>
        </table>
      </div>}
    </section>)}
  </div>
}
