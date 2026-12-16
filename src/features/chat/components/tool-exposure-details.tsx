import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Badge } from "@/components/ui/badge"
import type { RunObservation } from "@/features/chat/api/chat-api"

type Tool = NonNullable<RunObservation["data"]["tool_exposure"]>[number]

// A page belongs to one run. Different model request scopes can interleave,
// including nested scopes that themselves contain the ":model:" separator.
export function previousPreparedRecords(records: RunObservation[]) {
  const result = new Map<number, RunObservation>()
  const latest = new Map<string, RunObservation>()
  for (const record of records.filter(row => row.stage === "prepared").sort((a, b) => a.seq - b.seq)) {
    const boundary = record.request_id.lastIndexOf(":model:")
    if (boundary <= 0 || !Number.isSafeInteger(record.execution_epoch)) continue
    const subject = `${record.execution_epoch}:${record.request_id.slice(0, boundary)}`
    const turn = record.data.turn
    if (turn == null || !Number.isSafeInteger(turn) || turn < 0 ||
        !record.request_id.endsWith(`:model:${turn}`) || !comparableTools(record)) {
      latest.delete(subject)
      continue
    }
    const previous = latest.get(subject)
    if (previous && previous.seq < record.seq && previous.data.turn === turn - 1) {
      result.set(record.seq, previous)
    }
    latest.set(subject, record)
  }
  return result
}

function comparableTools(record?: RunObservation) {
  const tools = record?.data.tool_exposure
  if (!tools || tools.length !== record?.data.total_tools ||
      tools.some(tool => !tool.name || !tool.source || !tool.content_hash ||
        !Number.isSafeInteger(tool.bytes) || tool.bytes < 0)) return null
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

export function ToolExposureDetails({ current, previous, initiallyOpen = false }: {
  current: RunObservation
  previous?: RunObservation
  initiallyOpen?: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(initiallyOpen)
  const tools = current.data.tool_exposure
  if (!tools) return null
  const bytes = tools.reduce((total, tool) => total + tool.bytes, 0)
  const present = open ? comparableTools(current) : null
  const before = present ? comparableTools(previous) : null
  const removed = before && present ? Array.from(before.keys()).filter(name => !present.has(name)) : []
  const complete = current.data.total_tools === tools.length
  return (
    <details open={open} className="min-w-0 rounded-lg bg-muted/40 p-3" data-tool-exposure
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
