import { useContext, useLayoutEffect, useMemo, useRef } from "react"
import { useTranslation } from "react-i18next"
import {
  MarkdownDelegateProvider,
  documentClass,
  parseDocument,
  renderDocument,
} from "@/app/dsh/markdown-renderer.js"
import { DockActions } from "@/app/dsh/resource-actions"

export function MachineMarkdown({
  environment,
  path,
  content,
}: {
  environment: string
  path: string
  content: string
}) {
  const { t } = useTranslation(),
    actions = useContext(DockActions)
  const root = useRef<HTMLElement>(null)
  const parsed = useMemo(() => parseDocument(content), [content])
  const blocks = useMemo(
    () =>
      renderDocument(
        parsed,
        {
          code: {
            copyLabel: t("common.copy"),
            copiedLabel: t("fileReferences.copied"),
            toolbarLabels: {
              codeLabel: t("workbench.code"),
              wrapLabel: t("workbench.wrap"),
              unwrapLabel: t("workbench.unwrap"),
            },
          },
          footnotes: t("workbench.footnotes"),
        },
        () => undefined,
      ),
    [parsed, t],
  )
  useLayoutEffect(() => {
    const counts = new Map<string, number>()
    for (const heading of root.current?.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6") ?? []) {
      const slug = (heading.textContent || "")
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}_\s-]/gu, "")
        .replace(/\s+/g, "-")
      const n = counts.get(slug) ?? 0
      heading.dataset.anchor = n ? slug + "-" + n : slug
      counts.set(slug, n + 1)
    }
  }, [blocks])
  function open(key: string) {
    const destination = parsed.links.get(key) ?? parsed.links.get("./" + key)
    if (!destination || /^(?:[a-z]+:|\/\/)/i.test(destination)) return
    try {
      if (destination.startsWith("#")) {
        root.current
          ?.querySelector<HTMLElement>(
            '[data-anchor="' + CSS.escape(decodeURIComponent(destination.slice(1))) + '"]',
          )
          ?.scrollIntoView()
        return
      }
      const base = new URL(path.startsWith("/") ? path : "/" + path, "https://machine.invalid")
      const to = new URL(destination, base)
      if (to.origin === base.origin)
        actions?.openResource({
          kind: "machine",
          environment,
          path: decodeURIComponent(to.pathname),
          directory: to.pathname.endsWith("/"),
        })
    } catch {
      /* The daemon only receives valid paths. */
    }
  }
  return (
    <article
      className={
        documentClass + " min-w-0 py-2 [overflow-wrap:anywhere] [&_table]:block [&_table]:overflow-x-auto"
      }
      ref={root}
    >
      <MarkdownDelegateProvider openFile={open}>{blocks}</MarkdownDelegateProvider>
    </article>
  )
}
