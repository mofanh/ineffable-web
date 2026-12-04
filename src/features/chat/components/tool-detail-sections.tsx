import type { ToolDetail } from "../model/tool-call-presentation"

export function ToolDetailSections({ details }: { details: ToolDetail[] }) {
  return (
    <dl className="overflow-hidden rounded-xl border border-border/60 bg-muted/35">
      {details.map(({ label, content }, index) => (
        <div key={index} className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2.5 not-first:border-t not-first:border-border/60" data-tool-detail>
          <dt className="shrink-0 text-[11px] text-muted-foreground">{label}</dt>
          <dd className="max-h-56 min-w-0 flex-[1_1_10rem] overflow-auto whitespace-pre-wrap wrap-anywhere font-mono text-[11px] leading-relaxed">{content}</dd>
        </div>
      ))}
    </dl>
  )
}
