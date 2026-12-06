type JsonObject = Record<string, unknown>

function parseJsonObject(value: string | null | undefined): JsonObject | null {
  if (!value?.trim()) return null
  try {
    const parsed: unknown = JSON.parse(value)
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as JsonObject)
      : null
  } catch {
    return null
  }
}

export function parseLeadingJsonObject(value: string | null | undefined) {
  const direct = parseJsonObject(value)
  if (direct || !value) return direct

  const source = value.trimStart()
  if (!source.startsWith("{")) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]
    if (inString) {
      if (escaped) escaped = false
      else if (character === "\\") escaped = true
      else if (character === '"') inString = false
      continue
    }
    if (character === '"') {
      inString = true
      continue
    }
    if (character === "{") depth += 1
    else if (character === "}") {
      depth -= 1
      if (depth === 0) return parseJsonObject(source.slice(0, index + 1))
    }
  }
  return null
}

/** Expose complete top-level fields of a streamed argument object for previews.
 * Only JSON that parses as a whole prefix is displayed. */
export function parsePartialJsonObject(value: string) {
  const source = value.slice(0, 8192).trimStart()
  if (!source.startsWith("{")) return null
  let depth = 0
  let inString = false
  let escaped = false
  let lastFieldEnd = -1
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]
    if (inString) {
      if (escaped) escaped = false
      else if (character === "\\") escaped = true
      else if (character === '"') inString = false
    } else if (character === '"') inString = true
    else if (character === "{" || character === "[") depth += 1
    else if (character === "}" || character === "]") {
      depth -= 1
      if (depth === 0) return parseJsonObject(source)
    } else if (character === "," && depth === 1) {
      lastFieldEnd = index
    }
  }
  const complete = !inString && depth === 1 ? parseJsonObject(source + "}") : null
  return complete ?? (lastFieldEnd > 0 ? parseJsonObject(source.slice(0, lastFieldEnd) + "}") : null)
}
