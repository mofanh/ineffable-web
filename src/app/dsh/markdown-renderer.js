// Parse authored links once with the same grammar and renderer as DSH's settled documents.
// Local destinations stay with the source document, including reference-style Markdown.
import { parseGfmWithMath } from "@deepseek-ai/dsh-client-ui-primitives/src/markdown/parse.ts"
import { collectReferenceTargets, createReferenceTargets, renderBlocks, renderFootnoteSection, wrapBlockChildren } from "@deepseek-ai/dsh-client-ui-primitives/src/markdown/render.tsx"
import { MarkdownDelegateProvider } from "@deepseek-ai/dsh-client-ui-primitives/src/markdown/MarkdownDelegate.tsx"
import markdown from "@deepseek-ai/dsh-client-ui-primitives/src/markdown/MarkdownText.module.css"
import documentStyles from "@deepseek-ai/dsh-client-ui-sidebar-documentpreview/src/client/markdown/MarkdownBody.module.css"
import "katex/dist/katex.min.css"
export { MarkdownDelegateProvider }
export const documentClass = [
  documentStyles.document, markdown.markdown,
  "[overflow-wrap:anywhere] [&_pre]:overflow-x-auto [&_table]:block [&_table]:overflow-x-auto",
].join(" ")

export function parseDocument(text, workspace) {
  const tree = parseGfmWithMath(text)
  const links = new Map()
  const definitions = createReferenceTargets()
  collectReferenceTargets(tree.children, definitions)
  // Definitions are AST nodes. Keep the authored destination before rewriting any definition.
  const authored = new Map([...definitions.definitions].map(([key, node]) => [key, node.url]))
  const nodes = [tree]
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]
    if (node.type === "image" || node.type === "imageReference") {
      const url = node.url ?? authored.get(node.identifier?.toUpperCase())
      const absolute = typeof url === "string" && /^(?:https?:)?\/\//i.test(url)
      const scope = typeof url === "string" && (/^workspace:\/\/([^/]+)/i.exec(url) || /^\/workspace\/([^/]+)\/objects\//i.exec(url))
      if (absolute || (scope && scope[1].toLowerCase() !== workspace?.toLowerCase())) {
        node.type = "link"
        node.url = url.startsWith("//") ? "https:" + url : url
        node.children = [{ type: "text", value: node.alt || node.url }]
      }
    }
    if (node.children) nodes.push(...node.children)
    if (typeof node.url !== "string") continue
    // External links remain standard links. Local destinations require an authorized lookup.
    if (/^mailto:/i.test(node.url)) continue
    if (/^https?:\/\//i.test(node.url)) {
      try {
        const absolute = new URL(node.url)
        if (absolute.origin !== window.location.origin) continue
        node.url = absolute.pathname + absolute.search + absolute.hash
      } catch { continue }
    }
    const key = "./document-resource-" + links.size
    links.set(key, node.url)
    node.url = key
  }
  return { tree, links }
}
export function renderDocument(parsed, labels, resolveImage) {
  const targets = createReferenceTargets()
  collectReferenceTargets(parsed.tree.children, targets)
  const context = { streaming: false, labels, pathImages: { resolve: resolveImage }, omitHtml: true, targets, footnoteOrder: [], footnoteCounts: new Map() }
  const blocks = wrapBlockChildren(renderBlocks(parsed.tree.children.map((node, i) => ({ node, key: node.position?.start.offset ?? i })), context), false)
  const footnotes = renderFootnoteSection(context)
  return footnotes ? [...blocks, footnotes] : blocks
}
