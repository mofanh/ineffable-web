import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Badge } from "@/components/ui/badge"
import type { RunObservation } from "@/features/chat/api/chat-api"

type Tool = NonNullable<RunObservation["data"]["tool_exposure"]>[number]

// One page already belongs to one run. Never skip a record with missing metadata
// to manufacture a comparison against an older set, or infer from wire names.
export function previousPreparedRecords(records: RunObservation[]) {
  const result = new Map<number, RunObservation>()
  let previous: RunObservation | undefined
  for (const record of records.filter(row => row.stage === "prepared").sort((a, b) => a.seq - b.seq)) {
    if (previous && previous.execution_epoch === record.execution_epoch && previous.seq < record.seq) {
      result.set(record.seq, previous)
    }
    previous = record
  }
  return result
}

function comparableTools(record?: RunObservation) {
  const tools = record?.data.tool_exposure
  if (!tools || tools.length !== record?.data.total_tools ||
      tools.some(tool => !tool.name || !tool.content_hash)) return null
  const byName = new Map(tools.map(tool => [tool.name, tool]))
  return byName.size === tools.length ? byName : null
}

function toolChange(tool: Tool, before: Map<string, Tool> | null) {
  if (!before) return null
  const old = before.get(tool.name)
  if (!old) return "added"
  if (old.content_hash !== tool.content_hash) return "changed"
  return old.source !== tool.source ? "reasonChanged" : null
}

export function ToolExposureDetails({ current, previous }: {
  current: RunObservation
  previous?: RunObservation
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const tools = current.data.tool_exposure
  if (!tools) return null
  const bytes = tools.reduce((total, tool) => total + tool.bytes, 0)
  const present = open ? comparableTools(current) : null
  const before = present ? comparableTools(previous) : null
  const removed = before && present ? Array.from(before.keys()).filter(name => !present.has(name)) : []
  const complete = current.data.total_tools === tools.length
  return (
    <details className="min-w-0 rounded-lg bg-muted/40 p-3" data-tool-exposure
      onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-medium [overflow-wrap:anywhere]">
        {t("trajectory.exposure.title")} · {current.data.total_tools ?? tools.length}
        <span className="text-xs font-normal text-muted-foreground">
          {" · "}{complete ? `${bytes.toLocaleString()} ${t("trajectory.bytes")}` : t("trajectory.truncated")}
        </span>
      </summary>
      {open && <>
        <p className="mt-2 text-xs text-muted-foreground">{t("trajectory.exposure.hint")}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {t(before ? "trajectory.exposure.comparison" : "trajectory.exposure.noComparison")}
        </p>
        <ul className="mt-2 divide-y text-xs">
          {tools.map((tool, index) => {
            const change = toolChange(tool, before)
            return <li key={index} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 py-2">
              <code className="min-w-0 break-all">{tool.name}</code>
              <span className="break-words text-muted-foreground [overflow-wrap:anywhere]">
                {t(`trajectory.exposure.reasons.${tool.source}`, { defaultValue: t("trajectory.unknown") })}
              </span>
              {change && <Badge variant="outline">{t(`trajectory.exposure.${change}`)}</Badge>}
              <span className="ml-auto tabular-nums">{tool.bytes.toLocaleString()} {t("trajectory.bytes")}</span>
            </li>
          })}
          {removed.map(name => <li key={name} className="flex flex-wrap items-baseline gap-2 py-2 text-muted-foreground">
            <code className="min-w-0 break-all">{name}</code><Badge variant="outline">{t("trajectory.removed")}</Badge>
          </li>)}
        </ul>
      </>}
    </details>
  )
}
