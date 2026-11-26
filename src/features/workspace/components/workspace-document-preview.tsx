import { useTranslation } from "react-i18next"
import { ResourceMarkdown } from "./resource-markdown"
import type { WorkspaceObject } from "../api/workspace-api"
function getFileKind(object: WorkspaceObject | null) {
  const name = object?.name.toLowerCase() ?? ""
  const mimeType = object?.mime_type?.toLowerCase() ?? ""

  if (name.endsWith(".md") || name.endsWith(".markdown")) {
    return "markdown"
  }
  if (name.endsWith(".html") || name.endsWith(".htm") || mimeType.includes("html")) {
    return "html"
  }
  if (name.endsWith(".json") || mimeType.includes("json")) {
    return "json"
  }

  return "text"
}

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
  const fileKind = getFileKind(object)
  if (fileKind === "markdown" && object) return <ResourceMarkdown content={content} object={object} compact={compact} />

  if (fileKind === "html") {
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

  const displayContent =
    fileKind === "json"
      ? (() => {
          try {
            return JSON.stringify(JSON.parse(content), null, 2)
          } catch {
            return content
          }
        })()
      : content

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-10">
      <pre className="min-h-[420px] overflow-auto rounded-lg border bg-muted/30 p-5 font-mono text-sm leading-6 text-foreground">
        {displayContent || t("workspace.preview.emptyFile")}
      </pre>
    </div>
  )
}
