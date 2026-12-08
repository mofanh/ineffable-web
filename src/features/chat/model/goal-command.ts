export type GoalCommand =
  | { action: "show" | "pause" | "resume" | "clear" }
  | { action: "start" | "edit"; objective: string }

export const MAX_GOAL_ROUNDS = 1024
export const GOAL_COMMAND_PREFIX = /^\s*(\/goal)(?=\s|$)/iu

export function readGoalCommand(text: string): GoalCommand | null {
  const match = GOAL_COMMAND_PREFIX.exec(text)
  if (!match) return null
  const suffix = text.slice(match[0].length).trim()
  if (!suffix) return { action: "show" }
  switch (suffix.toLowerCase()) {
    case "pause": return { action: "pause" }
    case "resume": return { action: "resume" }
    case "clear": return { action: "clear" }
  }
  const edit = /^edit(?:\s+([\s\S]*))?$/iu.exec(suffix)
  return edit ? { action: "edit", objective: edit[1] ?? "" } : { action: "start", objective: suffix }
}
