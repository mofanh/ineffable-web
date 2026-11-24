import * as React from "react"
import MarkdownIt from "markdown-it"
import { useTranslation } from "react-i18next"
import { ResourceMarkdown } from "./resource-markdown"
import type { WorkspaceObject } from "../api/workspace-api"
import { cn } from "@/lib/utils"

const markdownIt = new MarkdownIt({
  breaks: true,
  html: false,
  linkify: true,
})

const DOCUMENT_CLASS =
  "mx-auto w-full max-w-4xl px-6 py-12 text-foreground md:px-10 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 [&_h1]:mb-6 [&_h1]:text-4xl [&_h1]:font-bold [&_h1]:leading-tight [&_h2]:mb-4 [&_h2]:mt-8 [&_h2]:text-2xl [&_h2]:font-semibold [&_h3]:mb-3 [&_h3]:mt-6 [&_h3]:text-xl [&_h3]:font-semibold [&_p]:my-3 [&_p]:text-base [&_p]:leading-7 [&_ul]:my-4 [&_ol]:my-4 [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-6 [&_ol]:pl-6 [&_li]:my-2 [&_li]:text-base [&_li]:leading-7 [&_pre]:my-5 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:bg-muted/40 [&_pre]:p-4 [&_pre]:text-sm [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.9em] [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_blockquote]:my-5 [&_blockquote]:border-l-4 [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground [&_a]:underline [&_a]:underline-offset-4"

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
  compact,
}: {
  object: WorkspaceObject | null
  content: string
  compact: boolean
}) {
  const { t } = useTranslation()
  const fileKind = getFileKind(object)
  const useDockReader = import.meta.env.VITE_WORKBENCH_PROFILE === "dsh" && fileKind === "markdown" && !!object
  const renderedMarkdown = React.useMemo(() => useDockReader ? "" : markdownIt.render(content), [content, useDockReader])
  if (useDockReader && object) return <ResourceMarkdown content={content} object={object} />

  if (fileKind === "markdown") {
    return (
      <article
        className={cn(
          DOCUMENT_CLASS,
          compact && "max-w-3xl py-8 [&_h1]:mb-5 [&_h1]:text-3xl [&_li]:my-1.5 [&_li]:text-sm [&_li]:leading-6"
        )}
        dangerouslySetInnerHTML={{ __html: renderedMarkdown }}
      />
    )
  }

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
