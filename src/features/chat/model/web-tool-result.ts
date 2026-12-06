import { parseLeadingJsonObject } from "./leading-json-object"
import { objectValue } from "./chat-parsing"
import { i18n } from "@/lib/i18n/i18n"

export function safeWebSourceUrl(value: unknown): string | null {
  if (typeof value !== "string") return null
  try {
    const url = new URL(value)
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
      ? url.href : null
  } catch { return null }
}

export function parseWebToolResult(output: unknown) {
  const value = typeof output === "string" ? parseLeadingJsonObject(output) : objectValue(output)
  if (value?.schema_version !== 1 || (value.kind !== "web_search" && value.kind !== "web_fetch")) return null
  const statusCode = typeof value.status_code === "number" && Number.isInteger(value.status_code)
    && value.status_code >= 100 && value.status_code <= 599 ? value.status_code : null
  const warnings = Array.isArray(value.warnings) ? value.warnings.slice(0, 20).flatMap((item: unknown) => {
    if (!item || typeof item !== "object") return []
    const row = item as Record<string, unknown>
    return typeof row.source === "string" && typeof row.code === "string"
      ? [{ source: row.source.slice(0, 80), code: row.code }] : []
  }) : []
  if (typeof value.error === "string") return {
    kind: value.kind, error: value.error,
    code: typeof value.code === "string" ? value.code : "",
    retryAfter: typeof value.retry_after_seconds === "number" && Number.isFinite(value.retry_after_seconds)
      && value.retry_after_seconds > 0 && value.retry_after_seconds <= 3600 ? Math.ceil(value.retry_after_seconds) : null,
    warnings, statusCode,
  } as const
  if (value.content_origin !== "untrusted_external") return null
  if (value.kind === "web_search" && Array.isArray(value.results)) {
    return {
      kind: "web_search" as const,
      partial: value.partial === true,
      warnings,
      providers: [...new Set((Array.isArray(value.providers) ? value.providers.slice(0, 8) : [value.provider])
        .flatMap(provider => typeof provider === "string" && provider.trim() ? [provider.trim().slice(0, 80)] : []))],
      truncated: value.truncated === true,
      results: value.results.slice(0, 20).flatMap((item: unknown) => {
        if (!item || typeof item !== "object") return []
        const row = item as Record<string, unknown>
        const url = safeWebSourceUrl(row.url)
        if (!url || typeof row.title !== "string" || typeof row.snippet !== "string") return []
        const publishedAt = typeof row.published_at === "string" && row.published_at.length <= 40
          && Number.isFinite(Date.parse(row.published_at)) ? row.published_at : null
        return [{ url, title: row.title, snippet: row.snippet, publishedAt }]
      }),
    }
  }
  if (value.kind === "web_fetch" && typeof value.content === "string") {
    return {
      kind: "web_fetch" as const,
      url: safeWebSourceUrl(value.final_url),
      title: typeof value.title === "string" ? value.title : "",
      content: value.content,
      statusCode,
      truncated: value.truncated === true,
      hasMore: typeof value.next_offset === "number",
    }
  }
  return null
}
export type WebToolResult = NonNullable<ReturnType<typeof parseWebToolResult>>

export function webToolErrorHint(code: string | undefined, fallback = "") {
  switch (code) {
    case "rate_limited": return i18n.t("chat.agent.web.rateLimited")
    case "captcha": return i18n.t("chat.agent.web.captcha")
    case "timeout": return i18n.t("chat.agent.web.timeout")
    case "busy": return i18n.t("chat.agent.web.busy")
    case "filters_unsupported": return i18n.t("chat.agent.web.filtersUnsupported")
    default: return fallback
  }
}
