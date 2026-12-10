export type OfficePreviewFormat = "docx" | "xlsx" | "pptx"
type Parts = { parts: Record<string, string>; truncated: boolean }
export type OfficeSection = { label: string; paragraphs?: string[]; sheet?: { columns: string[]; rows: { number: number; values: Record<string, string> }[] } }

export function documentPreviewFormat(mime: string | undefined | null, name: string): OfficePreviewFormat | "pdf" | null {
  if (mime === "application/pdf") return "pdf"
  const suffix = name.toLowerCase().split(".").at(-1)
  return suffix === "docx" || suffix === "xlsx" || suffix === "pptx" || suffix === "pdf" ? suffix : null
}

function orderPaths(parts: Record<string, string>, pattern: RegExp) {
  return Object.keys(parts).filter(path => pattern.test(path)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
}

function parseXml(content: string | undefined) {
  if (!content || /<!\s*DOCTYPE/i.test(content)) return null
  const document = new DOMParser().parseFromString(content, "application/xml")
  return document.getElementsByTagNameNS("*", "parsererror").length ? null : document
}

function elements(parent: Document | Element | null, tag: string) {
  return Array.from(parent?.getElementsByTagNameNS("*", tag) ?? [])
}

function textOf(node: Element, tag = "t") {
  return elements(node, tag).map(item => item.textContent ?? "").join("")
}

function spreadsheetPaths(parts: Record<string, string>) {
  const rels = elements(parseXml(parts["xl/_rels/workbook.xml.rels"]), "Relationship")
  const paths = new Map(rels.map(rel => [rel.getAttribute("Id"), rel.getAttribute("Target")]))
  const sheets = elements(parseXml(parts["xl/workbook.xml"]), "sheet")
  const mapped = sheets.flatMap(sheet => {
    const id = Array.from(sheet.attributes).find(attr => attr.localName === "id")?.value ?? null
    const target = paths.get(id)
    const name = sheet.getAttribute("name")
    const path = target?.startsWith("/") ? target.slice(1) : "xl/" + target
    return /^xl\/worksheets\/sheet\d+\.xml$/.test(path) ? [{ path, name }] : []
  })
  return mapped.length ? mapped : orderPaths(parts, /^xl\/worksheets\/sheet\d+\.xml$/).map(path => ({ path, name: null }))
}

function columnName(column: number) {
  let name = ""
  for (let index = column + 1; index > 0; index = Math.floor((index - 1) / 26)) {
    name = String.fromCharCode(65 + (index - 1) % 26) + name
  }
  return name
}

function spreadsheetRows(document: Document, shared: string[]) {
  const allRows = elements(document, "row")
  const columns = new Set<string>()
  let clipped = allRows.length > 120
  const rows = allRows.slice(0, 120).map((row, index) => {
    const cells = elements(row, "c")
    clipped ||= cells.length > 30
    const values: Record<string, string> = Object.create(null)
    cells.slice(0, 30).forEach((cell, cellIndex) => {
      const name = cell.getAttribute("r")?.match(/^([A-Z]{1,3})\d+$/)?.[1] ?? columnName(cellIndex)
      if (!columns.has(name) && columns.size === 30) { clipped = true; return }
      columns.add(name)
      const type = cell.getAttribute("t")
      const raw = textOf(cell, "v")
      values[name] = type === "s" ? shared[Number(raw)] ?? "" : type === "inlineStr" ? textOf(cell) : raw
    })
    return { number: Number(row.getAttribute("r")) || index + 1, values }
  })
  return { clipped, sheet: { columns: Array.from(columns).sort((a, b) => a.length - b.length || a.localeCompare(b, "en")), rows } }
}

function parseParts(format: OfficePreviewFormat, { parts, truncated }: Parts) {
  let clipped = truncated
  const sections: OfficeSection[] = []
  if (format === "xlsx") {
    const shared = elements(parseXml(parts["xl/sharedStrings.xml"]), "si").map(node => textOf(node))
    for (const { path, name } of spreadsheetPaths(parts)) {
      const document = parseXml(parts[path])
      if (!document) { clipped = true; continue }
      const parsed = spreadsheetRows(document, shared)
      clipped ||= parsed.clipped
      sections.push({ label: name ?? "", sheet: parsed.sheet })
    }
  } else {
    const paths = format === "docx" ? ["word/document.xml"] : orderPaths(parts, /^ppt\/slides\/slide\d+\.xml$/)
    for (const path of paths) {
      const document = parseXml(parts[path])
      if (!document) { clipped = true; continue }
      const paragraphs = elements(document, "p")
      clipped ||= paragraphs.length > 250
      sections.push({ label: "", paragraphs: paragraphs.slice(0, 250).map(node => textOf(node)).filter(text => text.trim()) })
    }
  }
  if (!sections.length) throw new Error("Office document body is unavailable")
  return { sections, truncated: clipped }
}

export async function readOfficePreview(format: OfficePreviewFormat, blob: Blob, signal: AbortSignal) {
  const bytes = await blob.arrayBuffer()
  signal.throwIfAborted()
  const worker = new Worker(new URL("./office-preview.worker.ts", import.meta.url), { type: "module" })
  const parts = await new Promise<Parts>((resolve, reject) => {
    const abort = () => done(() => reject(signal.reason))
    const timer = setTimeout(() => done(() => reject(new Error("Office preview timed out"))), 5000)
    function done(finish: () => void) {
      worker.terminate()
      signal.removeEventListener("abort", abort)
      clearTimeout(timer)
      finish()
    }
    signal.addEventListener("abort", abort, { once: true })
    worker.onmessage = ({ data }: MessageEvent<Parts | null>) => done(() => data ? resolve(data) : reject(new Error("Invalid Office package")))
    worker.onerror = () => done(() => reject(new Error("Could not read Office package")))
    worker.postMessage({ format, bytes }, [bytes])
  })
  return parseParts(format, parts)
}
