import type { ComponentType } from "react"
export type TrajectoryCell = { index: number; kind: "message" | "tool" | "user" | "system"; text: string; timeSeconds: number | null; startedAt?: number; isError?: boolean }
export type TimelineRange = { start: number; end: number }
export const TrajectoryOverview: ComponentType<{
  language: string
  turns: {turn: number | null; groups: {cells: TrajectoryCell[]}[]}[]
  mode: "sequence" | "duration"
  range: TimelineRange | null
  onRangeChange(range: TimelineRange | null): void
  onRecordSelect(index: number): void
  onRecordFocus(index: number): void
  searchMatchIndexes?: ReadonlySet<number> | null
}>
