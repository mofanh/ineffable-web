import { webToolErrorHint, type WebToolResult } from "@/features/chat/model/web-tool-result"
import { getCurrentLocale, i18n } from "@/lib/i18n/i18n"

export function WebToolResultDetails({ result }: { result: WebToolResult }) {
  const partial = !("error" in result) && result.kind === "web_search" && result.partial
  const warnings = ("warnings" in result ? result.warnings : null) ?? []
  return (
    <div className="space-y-2">
      {"error" in result ? <>
        <p className="text-destructive">{webToolErrorHint(result.code, result.error)}</p>
        {result.statusCode ? <p className="text-muted-foreground">HTTP {result.statusCode}</p> : null}
        {result.retryAfter ? <p>{i18n.t("chat.agent.web.retryAfter", { seconds: result.retryAfter })}</p> : null}
      </> : <>
        {partial ? <p className="text-amber-700 dark:text-amber-400">{i18n.t("chat.agent.web.partialHint")}</p> : null}
        {result.kind === "web_search" ? result.results.length ? <ul className="space-y-3">
          {result.results.map((source, index) => <li key={`${source.url}:${index}`}>
            <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 wrap-anywhere">{source.title || source.url}</a>
            <p className="text-muted-foreground wrap-anywhere">
              {new URL(source.url).hostname}
              {source.publishedAt ? <> · <time dateTime={source.publishedAt}>
                {new Date(source.publishedAt).toLocaleDateString(getCurrentLocale(), { dateStyle: "medium", timeZone: "UTC" })}
              </time></> : null}
            </p>
            {source.snippet ? <p className="mt-1 whitespace-pre-wrap wrap-anywhere">{source.snippet}</p> : null}
          </li>)}
        </ul> : <p>{i18n.t("chat.agent.web.empty")}</p> : <>
          {result.url ? <a href={result.url} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 wrap-anywhere">{result.title || result.url}</a> : null}
          {result.statusCode ? <p className="text-muted-foreground">HTTP {result.statusCode}</p> : null}
          <p className="max-h-80 overflow-y-auto whitespace-pre-wrap wrap-anywhere">{result.content}</p>
          {result.hasMore ? <p className="text-muted-foreground">{i18n.t("chat.agent.web.window")}</p> : null}
        </>}
        {result.kind === "web_search" && result.providers.length ? <p className="text-muted-foreground">
          {i18n.t("chat.agent.web.providers", { providers: result.providers.join("、") })}
        </p> : null}
        {result.truncated ? <p className="text-muted-foreground">{i18n.t("chat.agent.web.truncated")}</p> : null}
      </>}
      {warnings.length ? <ul className="text-muted-foreground space-y-1">
        {warnings.map((warning, index) => <li key={`${warning.source}:${index}`}>
          {warning.source} · {webToolErrorHint(warning.code, i18n.t("chat.agent.web.sourceUnavailable"))}
        </li>)}
      </ul> : null}
    </div>
  )
}
