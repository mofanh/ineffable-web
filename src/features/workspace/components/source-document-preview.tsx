import { useMemo, type CSSProperties } from "react"
import { useTranslation } from "react-i18next"
import { CodeBlock, languageForPath } from "@/app/dsh/document-primitives.js"
import styles from "./source-document-preview.module.css"

function canRenderLineGutter(content: string) {
  // Dense files still get a text preview without mounting one node per line.
  let offset = -1
  for (let line = 0; line < 5_000; line++) {
    offset = content.indexOf("\n", offset + 1)
    if (offset < 0) return true
  }
  return false
}

export function SourceDocumentPreview({ path, content, startLine = 1, language }: {
  path: string
  content: string
  startLine?: number
  language?: string
}) {
  const { t } = useTranslation()
  const numbered = useMemo(() => canRenderLineGutter(content), [content])
  const lang = numbered ? languageForPath(path) ?? language ?? "text" : "text"
  const paged = numbered && startLine > 1
  return <section className={paged ? styles.source + " " + styles.paged : styles.source}
    data-document-source={lang} aria-label={path}
    style={paged ? {
      "--source-line-offset": startLine - 1,
      "--source-line-gutter": `${String(startLine).length + 1}ch`,
    } as CSSProperties : undefined}>
    {content ? <CodeBlock
      code={content}
      lang={lang}
      className={styles.block}
      lineNumbers={numbered}
      copyLabel={t("common.copy")}
      copiedLabel={t("workspace.preview.copiedCode")}
      toolbarLabels={{
        codeLabel: t("workbench.code"),
        wrapLabel: t("workbench.wrap"),
        unwrapLabel: t("workbench.unwrap"),
      }}
    /> : <p className="p-4 text-sm text-muted-foreground">{t("workspace.preview.emptyFile")}</p>}
  </section>
}
