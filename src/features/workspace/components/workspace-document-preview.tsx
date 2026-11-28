import { useTranslation } from "react-i18next"
import { ResourceMarkdown } from "./resource-markdown"
import { SourceDocumentPreview } from "./source-document-preview"
import { workspaceFileCapabilities } from "../model/file-capabilities"
import type { WorkspaceObject } from "../api/workspace-api"

export function WorkspaceDocumentPreview({
  object,
  content,
  compact = false,
}: {
  object: WorkspaceObject | null
  content: string
  compact?: boolean
}) {
  const { t } = useTranslation()
  const name = object?.name ?? ""
  const mimeType = object?.mime_type?.toLowerCase() ?? ""
  if (object && /\.(?:md|markdown)$/i.test(name)) {
    return <ResourceMarkdown content={content} object={object} compact={compact} />
  }

  if (object && workspaceFileCapabilities(object).text && (/\.html?$/i.test(name) || mimeType.includes("html"))) {
    return (
      <div className="h-full min-h-[560px] p-4">
        <iframe
          title={object?.name ?? t("workspace.preview.htmlTitle")}
          srcDoc={content}
          sandbox=""
          className="h-full min-h-[560px] w-full rounded-lg border bg-white"
        />
      </div>
    )
  }

  return <SourceDocumentPreview
    path={object?.path || name}
    content={content}
    language={mimeType.includes("json") ? "json" : undefined}
  />
}
