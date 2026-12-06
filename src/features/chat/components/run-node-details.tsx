import { useCallback, useState } from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { DataState } from "@/components/app/data-state"
import { useApiResource } from "@/lib/app/use-api-resource"
import { getRunNodes } from "../api/context-records"

export function RunNodeDetails({ accessToken, conversation, run }: {
  accessToken: string; conversation: string; run: string
}) {
  const { t } = useTranslation()
  const [cursors, setCursors] = useState([0])
  const after = cursors.at(-1) ?? 0
  const load = useCallback(() => getRunNodes(accessToken, conversation, run, after), [accessToken, conversation, run, after])
  const resource = useApiResource({ load })
  const page = resource.data
  return <section data-trajectory-nodes={run} aria-label={t("chat.contextRecords.nodes")} className="max-h-[42%] shrink-0 overflow-auto border-t px-4 py-3 text-sm">
    <DataState state={resource.state} error={resource.error} onRetry={() => void resource.reload()}
      empty={page?.nodes.length === 0} emptyTitle={t("chat.contextRecords.noNodes")}>
      {page && <ul className="divide-y divide-border/60">
        {page.nodes.map(node => <li key={node.seq} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1.5" data-node-id={node.id}>
          <code className="wrap-anywhere text-xs text-foreground">{node.id}</code>
          <span className="text-xs text-muted-foreground">
            {node.turn != null && node.turn > 0 && t("workbench.trajectoryStep", { n: node.turn }) + " · "}{node.stage}
          </span>
          <span className={node.outcome === "failed" ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
            {node.outcome && t(`trajectory.statuses.${node.outcome}`, { defaultValue: node.outcome })}
            {node.category ? " · " + node.category : ""}
          </span>
          {node.duration_ms != null && <span className="ms-auto text-xs tabular-nums text-muted-foreground">{node.duration_ms} ms</span>}
        </li>)}
      </ul>}
      {(cursors.length > 1 || page?.next_seq != null) && <div className="mt-2 flex justify-end gap-1">
        <Button size="sm" variant="ghost" disabled={cursors.length < 2}
          onClick={() => setCursors(values => values.slice(0, -1))}>{t("trajectory.previous")}</Button>
        <Button size="sm" variant="ghost" disabled={page?.next_seq == null}
          onClick={() => { if (page?.next_seq != null) setCursors(values => [...values, page.next_seq!]) }}>{t("trajectory.next")}</Button>
      </div>}
    </DataState>
  </section>
}
