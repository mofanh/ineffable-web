// One draft body, one transport representation. A quote inserted in the
// composer owns the two line breaks on each side, never adjacent user text.
export type TextQuote = { from: number; to: number; text: string }
const prefix = /^ {0,3}>(?:[ \t]|$)/u

export function quoteBlock(text: string) {
  return "\n\n" + text.replace(/\r\n?/g, "\n").split("\n").map(line => "> " + line).join("\n") + "\n\n"
}

export function messageQuotes(text: string): TextQuote[] {
  if (!text.includes(">")) return []
  const results: TextQuote[] = []
  let from = 0
  let lines: string[] = []
  let offset = 0
  function finish() {
    if (!lines.length) return
    const body = lines.join("\n")
    if (body.trim()) results.push({ from, to: offset - 1, text: body })
    lines = []
  }
  for (const line of text.split("\n")) {
    const part = prefix.exec(line)
    if (part) {
      if (!lines.length) from = offset
      lines.push(line.slice(part[0].length).replace(/\r$/, ""))
    } else finish()
    offset += line.length + 1
  }
  finish()
  return results
}

// Pasted and recalled Markdown can still be edited as text. Only complete
// blocks with their own boundaries are folded in the editor.
export function draftQuotes(text: string) {
  const result: TextQuote[] = []
  for (const quote of messageQuotes(text)) {
    const from = quote.from - 2
    const to = quote.to + 2
    if (from >= (result.at(-1)?.to ?? 0) && text.startsWith("\n\n", from) && text.startsWith("\n\n", quote.to)) {
      result.push({ ...quote, from, to })
    }
  }
  return result
}

// After handoff only the Markdown remains. Adjacent quotes are separated
// by a blank line. Leave line breaks the author typed elsewhere intact.
export function quotePrompt(text: string) {
  const quotes = draftQuotes(text)
  if (!quotes.length) return text.trim()
  const parts: string[] = []
  let offset = 0
  for (const quote of quotes) {
    const before = text.slice(offset, quote.from)
    if (before) parts.push(before)
    parts.push(text.slice(quote.from + 2, quote.to - 2))
    // Insertions add a single caret separator. Keep user-authored
    // indentation, spaces and extra line breaks on either side.
    offset = quote.to + (text[quote.to] === " " ? 1 : 0)
  }
  const remaining = text.slice(offset)
  if (remaining) parts.push(remaining)
  return parts.join("\n\n").trim()
}

// Restore sent Markdown when recalling a message with ArrowUp. Reinsert
// editor boundaries so adjacent excerpts can be removed independently.
export function recallQuotedInput(text: string) {
  const quotes = messageQuotes(text)
  if (!quotes.length) return text
  const parts: string[] = []
  let offset = 0
  for (const quote of quotes) {
    const value = text.slice(offset, quote.from)
    parts.push(value.replace(/^\r?\n(?:\r?\n)?/, "").replace(/\r?\n(?:\r?\n)?$/, ""))
    parts.push(quoteBlock(quote.text), " ")
    offset = quote.to
  }
  return parts.join("") + text.slice(offset).replace(/^\r?\n(?:\r?\n)?/, "")
}

// The file and skill scanners walk in source order. A quoted example cannot
// grant a file attachment or activate a skill, even inside mixed drafts.
export function quotedOffsets(text: string) {
  const quotes = messageQuotes(text)
  let index = 0
  return (at: number, length: number) => {
    while (index < quotes.length && quotes[index].to <= at) index++
    return index < quotes.length && quotes[index].from < at + length
  }
}
