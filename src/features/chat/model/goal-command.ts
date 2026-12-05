export type GoalCommand =
  | { action: "show" | "pause" | "resume" | "clear" }
  | { action: "start" | "edit"; objective: string }

export const DEFAULT_GOAL_ROUNDS = 8
export const MAX_GOAL_ROUNDS = 32

export function readGoalCommand(text: string): GoalCommand | null {
  const match = /^\/goal(?:\s+([\s\S]*))?$/iu.exec(text.trim())
  if (!match) return null
  const suffix = match[1]?.trim()
  if (!suffix) return { action: "show" }
  switch (suffix.toLowerCase()) {
    case "pause": return { action: "pause" }
    case "resume": return { action: "resume" }
    case "clear": return { action: "clear" }
  }
  const edit = /^edit(?:\s+([\s\S]*))?$/iu.exec(suffix)
  return edit ? { action: "edit", objective: edit[1] ?? "" } : { action: "start", objective: suffix }
}
