import { TrajectoryTimeline } from "@deepseek-ai/dsh-client-ui-trajectory/src/client/TrajectoryTimeline.tsx"
import { en, zh } from "@deepseek-ai/dsh-client-ui-trajectory/src/client/locales.ts"
import { createElement } from "react"
export function TrajectoryOverview({ language, ...props }) {
  const dict = language.startsWith("zh") ? zh : en
  const t = (key, values = {}) => (dict[key] || key).replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match)
  return createElement(TrajectoryTimeline, { ...props, t })
}
