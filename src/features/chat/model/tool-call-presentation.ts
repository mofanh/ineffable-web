import type { ToolCallView } from "@/features/chat/chat-pane-state"
import { objectValue, parseJsonObject, stringValue } from "./chat-parsing"
import { parseLeadingJsonObject, parsePartialJsonObject } from "./leading-json-object"
import { parseWebToolResult, webToolErrorHint } from "./web-tool-result"
import { workspaceResultReference, workspaceToolFileReference } from "../runtime/workspace-artifacts"
import { i18n } from "@/lib/i18n/i18n"
import type { resources } from "@/lib/i18n/resources"

type JsonObject = Record<string, unknown>
type ResultKind = "terminal" | "read" | "write" | "list" | "search" | "stat"
type ToolTitle = keyof typeof resources["zh-CN"]["translation"]["chat"]["agent"]["toolTitles"]
export type ToolProcessActivity = ResultKind | "image" | "edit" | "webSearch" | "webFetch" | "skill" | "subagent" | "question" | "tool"
type ToolOperation = { activity: ToolProcessActivity; title?: ToolTitle; target?: string; resultKind?: ResultKind }
export type ToolCallAction = { label: string; target: string | null; kind: ToolProcessActivity; targetIsDescription?: boolean }
export type ToolDetail = { label: string; content: string }
export type ToolSkillEntry = { name: string; description: string; source: string; provider: string }

export type TerminalCommandView = {
  command: string
  cwd: string
  result: JsonObject | null
  legacyOutput: string
  error: string
}

const TOOL_SUMMARY_MAX_LENGTH = 140
const BUILTIN_PROVIDER_PREFIX = /^(?:__capability_discovery|remote-sandbox|gateway-workspace|web-tools|agent-control-tools|delegation-plugin\/[^:]+)::/
const COMMAND_GROUPS = new Set(["workspace", "terminal", "tools", "skills", "web", "conversation"])
const QUALIFIED_COMMAND_GROUP = /^(workspace|terminal|web|conversation)__[0-9a-f]{16}(?=\.|$)/
const ANSI_ESCAPE_SEQUENCE = new RegExp(
  `${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]`, "g"
)

function inlineSummary(value: string) {
  const normalized = value.replace(ANSI_ESCAPE_SEQUENCE, "").replace(/\s+/g, " ").trim()
  if (!normalized) return null
  return normalized.length <= TOOL_SUMMARY_MAX_LENGTH
    ? normalized
    : `${normalized.slice(0, TOOL_SUMMARY_MAX_LENGTH - 1).trimEnd()}…`
}

function firstString(object: JsonObject | null, keys: readonly string[]) {
  for (const key of keys) {
    const value = stringValue(object?.[key])
    if (value.trim()) return value
  }
  return ""
}

function firstLine(value: string) {
  return value.trim().split(/\r?\n/, 1)[0] ?? ""
}

function taskText(value: unknown) {
  if (typeof value === "string") return value.trim()
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  const item = objectValue(value)
  const text = [item?.text, item?.content, item?.message, item?.path].find(field => typeof field === "string")
  return stringValue(text).trim()
}

function taskItems(value: unknown) {
  return Array.isArray(value) ? value.map(taskText).filter(Boolean) : []
}

function nativeTaskParts(input: JsonObject | null) {
  const field = input?.message ?? input?.task ?? input?.prompt ?? input?.input
  const message = taskText(field)
  const items = taskItems(input?.items)
  const aliasItems = taskItems(Array.isArray(field) ? field : objectValue(field)?.items)
  if (!aliasItems.length || !items.length) return { message, items: aliasItems.length ? aliasItems : items }
  const existing = new Set(aliasItems)
  const extra = [...new Set(items)].filter(item => !existing.has(item))
  return { message, items: [...aliasItems, ...extra] }
}

function delegationTasks(key: string, input: JsonObject | null) {
  if (key === "subagent_codex") return [{ content: stringValue(input?.prompt), title: "" }]
  let requests: unknown = input?.requests
  if (typeof requests === "string") {
    try { requests = JSON.parse(requests) } catch { requests = null }
  }
  const defaults = nativeTaskParts(input)
  const rows = Array.isArray(requests) && requests.length ? requests.map(objectValue) : [input]
  return rows.map(row => {
    const { message, items } = nativeTaskParts(row)
    return {
      title: stringValue(row?.title).trim(),
      content: [message || defaults.message, ...(items.length ? items : defaults.items)].filter(Boolean).join("\n"),
    }
  })
}

const delegationStatuses = {
  accepted: "accepted",
  pendinginit: "queued",
  running: "running",
  completed: "completed",
  errored: "failed",
  interrupted: "interrupted",
  shutdown: "stopped",
  notfound: "notFound",
} as const

function delegationStatus(status: unknown) {
  const value = stringValue(status) as keyof typeof delegationStatuses
  return Object.hasOwn(delegationStatuses, value)
    ? i18n.t(`chat.agent.toolResults.delegationStatus.${delegationStatuses[value]}`)
    : value
}

function delegationReceipt(result: JsonObject | null) {
  const identity = firstString(result, ["nickname", "agent_id"])
  if (!identity) return ""
  const status = delegationStatus(result?.status)
  const wait = result?.timed_out === true ? i18n.t("chat.agent.toolResults.delegationWaitEnded") : ""
  return [[identity, status, wait].filter(Boolean).join(" · "), stringValue(result?.final_message)]
    .filter(Boolean).join("\n")
}

function delegationDetails(key: string, tasks: ReturnType<typeof delegationTasks>, result: JsonObject | null, text: string, error: string): ToolDetail[] {
  const details = tasks.flatMap(({ content, title }, index) => content ? [{
    label: [tasks.length > 1
      ? i18n.t("chat.agent.toolResults.delegationTaskNumbered", { number: index + 1 })
      : i18n.t("chat.agent.toolResults.delegationTask"), title].filter(Boolean).join(" · "),
    content,
  }] : [])
  if (error) return [...details, { label: i18n.t("chat.agent.output"), content: error }]
  if (key === "subagent_codex") {
    const outcome = objectValue(result?.outcome)
    const answer = outcome?.status === "completed" ? stringValue(outcome.answer) : stringValue(result?.answer) || text
    if (answer.trim()) details.push({ label: i18n.t("chat.agent.output"), content: answer })
    return details
  }
  const batch = result?.spawned
  const spawned = Array.isArray(batch) ? batch : [result]
  const receipts = spawned.map(agent => delegationReceipt(objectValue(agent))).filter(Boolean)
  const queued = integer(result?.queued) ?? 0
  if (queued > 0) {
    receipts.push(i18n.t("chat.agent.toolResults.delegationQueued", { count: queued }))
  }
  if (Array.isArray(result?.rejected)) {
    // Indices refer to the normalized batch. Compare counts before assigning
    // a refusal to a requested item, since malformed items can be dropped.
    const matchesRequests = Array.isArray(batch) && result.queued === 0
      && spawned.length + result.rejected.length === tasks.length
    for (const rejected of result.rejected) {
      const rejection = objectValue(rejected)
      const reason = stringValue(rejection?.reason)
      if (!reason) continue
      const index = integer(rejection?.index)
      const number = matchesRequests && index !== null && index >= 0 && index < tasks.length ? index + 1 : null
      receipts.push(number === null
        ? i18n.t("chat.agent.toolResults.delegationRejected", { reason })
        : i18n.t("chat.agent.toolResults.delegationRejectedTask", { number, reason }))
    }
  }
  if (receipts.length) details.push({ label: i18n.t("chat.agent.toolResults.delegationReceipt"), content: receipts.join("\n\n") })
  return details
}

function integer(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null
}

function unwrapResult(output: string): { result: unknown; text: string } {
  const parsed = parseLeadingJsonObject(output)
  if (!parsed) {
    // Workspace spaces is an array, unlike other operation result objects.
    try {
      const result: unknown = JSON.parse(output)
      return { result, text: typeof result === "string" ? result : "" }
    }
    catch { return { result: null, text: output } }
  }
  const nested = parsed.result
  if (typeof nested === "string") {
    return { result: parseLeadingJsonObject(nested), text: nested }
  }
  return { result: nested ?? parsed, text: "" }
}

// read_file is a text protocol, not a JSON result. Only its final, tool-owned
// metadata footer can supply range/continuation facts; JSON in the file cannot.
function fileRead(output: unknown) {
  if (typeof output !== "string") return null
  const marker = "[read_file metadata] "
  const offset = output.lastIndexOf(marker)
  if (offset < 0 || (offset > 0 && output[offset - 1] !== "\n")) return null
  const metadata = parseJsonObject(output.slice(offset + marker.length))
  if (!metadata || typeof metadata.truncated !== "boolean" || typeof metadata.line_truncated !== "boolean") return null
  const count = integer(metadata.returned_lines)
  const total = integer(metadata.total_lines)
  const start = integer(metadata.start_line)
  const end = integer(metadata.end_line)
  if (count === null || count < 0 || total === null || total < count) return null
  if (count === 0) {
    if (metadata.start_line !== null || metadata.end_line !== null) return null
  } else if (start === null || end === null || start < 1 || end < start || end > total || end - start + 1 !== count) return null
  if (metadata.next_offset !== null && (integer(metadata.next_offset) === null || Number(metadata.next_offset) < 1)) return null
  const separatorLength = output.slice(offset - 2, offset) === "\n\n" ? 2 : 1
  return { window: metadata, content: output.slice(0, Math.max(0, offset - separatorLength)) }
}

// Display projection only: this never resolves aliases or executes a tool.
// Capability Runtime qualifies a group when multiple providers contribute to it.
function operationName(name: string) {
  return name.replace(QUALIFIED_COMMAND_GROUP, "$1")
}

function invocation(tool: ToolCallView, readArguments: boolean) {
  let name = stringValue(tool.name)
  let input = readArguments || COMMAND_GROUPS.has(operationName(name))
    ? (tool.status === "preparing" ? parsePartialJsonObject(tool.input) : parseJsonObject(tool.input))
    : null
  let payload: unknown = tool.output
  if (name === "tools" && input?.command === "call" && stringValue(input.name)) {
    name = stringValue(input.name).trim()
    input = objectValue(input.arguments)
    const envelope = parseLeadingJsonObject(tool.output)
    if (envelope && Object.hasOwn(envelope, "result") && stringValue(envelope.name).trim()) {
      // Discovery's provider::capability IDs are valid calls. The navigation
      // result carries the actual current operation name; no alias table is used.
      name = stringValue(envelope.name)
      payload = envelope.result
    } else {
      // Built-in qualified IDs carry their canonical operation. This only
      // labels pending calls, with status still driven by the tool lifecycle.
      const operation = operationName(name.replace(BUILTIN_PROVIDER_PREFIX, "").toLowerCase())
      if (operationFor(operation, null)?.title) name = operation
    }
  }
  const command = stringValue(input?.command).trim()
  const operation = operationName(name)
  const key = COMMAND_GROUPS.has(operation) && command ? `${operation}.${command}` : operation
  return { name, key, input, payload }
}

function invocationResult(key: string, payload: unknown, knownAction: boolean) {
  const text = typeof payload === "string" ? payload : ""
  if (key === "read_file") {
    return { result: fileRead(payload), text }
  }
  if (!knownAction || key === "write_file" || key === "apply_patch") return { result: null, text }
  return typeof payload === "string" ? unwrapResult(payload) : { result: payload, text: "" }
}

function webSearchQueries(input: JsonObject | null) {
  const values = Array.isArray(input?.queries) ? input.queries.slice(0, 4) : [input?.query]
  return [...new Set(values.map(value => stringValue(value).trim()).filter(Boolean))]
}

function operationFor(key: string, input: JsonObject | null): ToolOperation | null {
  const target = firstString(input, ["path", "reference"])
  switch (key) {
    case "read_file":
    case "workspace.read":
      return { activity: "read", title: "readFile", target, resultKind: "read" }
    case "read_image":
      return { activity: "image" }
    case "write_file":
    case "workspace.write":
      return { activity: "write", title: "writeFile", target, resultKind: "write" }
    case "workspace.edit":
      return { activity: "edit", title: "editFiles", target, resultKind: "write" }
    case "workspace.mkdir":
      return { activity: "edit", title: "createFolder", target }
    case "workspace.remove":
      return { activity: "edit", title: "deleteObject", target }
    case "workspace.move":
      return {
        activity: "edit",
        title: "moveObject",
        target: [stringValue(input?.source_path), stringValue(input?.destination_path)].filter(Boolean).join(" → "),
      }
    case "workspace.spaces":
      return { activity: "tool", title: "listSpaces", resultKind: "list" }
    case "workspace.list":
    case "list_dir":
      return { activity: "list", title: "listDirectory", target: target || (key === "list_dir" ? "." : "/"), resultKind: "list" }
    case "workspace.stat":
    case "file_exists":
      return { activity: "stat", title: "checkFile", target, resultKind: "stat" }
    case "workspace.search":
    case "grep":
      return {
        activity: "search", title: "searchFiles", resultKind: "search",
        target: [firstString(input, ["query", "pattern"]), target].filter(Boolean).join(" · "),
      }
    case "apply_patch":
      return {
        activity: "edit",
        title: "editFiles",
        target: Array.from(stringValue(input?.input).matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm), match => match[1]).join(", "),
      }
    case "exec_command":
      return { activity: "terminal", title: "executeCommand", resultKind: "terminal" }
    case "terminal.read":
      return { activity: "terminal", title: "readTerminal", resultKind: "terminal" }
    case "terminal.input":
      return {
        activity: "terminal",
        title: input && (input.chars === undefined || input.chars === "") ? "waitTerminal" : "inputTerminal",
        resultKind: "terminal",
      }
    case "terminal.stop":
      return { activity: "terminal", title: "stopTerminal", resultKind: "terminal" }
    case "terminal.list":
      return { activity: "terminal", title: "listTerminals", resultKind: "list" }
    case "web.search":
    case "web_search":
      return { activity: "webSearch", title: "webSearch", target: webSearchQueries(input).join(" · ") }
    case "web.fetch":
    case "web_fetch":
      return { activity: "webFetch", title: "webFetch", target: stringValue(input?.url) }
    case "skills.read":
      return { activity: "skill", title: "loadSkill", target: firstString(input, ["name", "skill_id"]) }
    case "skills.list":
      return { activity: "tool", title: "listSkills", resultKind: "list" }
    case "spawn_agent":
    case "subagent_codex":
      return { activity: "subagent", title: "delegateAgent" }
    case "wait_agent":
      return input?.id || input?.ids
        ? { activity: "subagent" }
        : { activity: "subagent", title: "waitAgentInput" }
    case "send_input":
      return { activity: "subagent", title: "sendAgentInput", target: stringValue(input?.id) }
    case "close_agent":
    case "resume_agent":
    case "agent_stats":
    case "fanout_wait":
    case "conversation.delegate":
    case "conversation.agents":
    case "conversation.read_agent":
    case "conversation.send_agent":
    case "conversation.close_agent":
      return { activity: "subagent" }
    case "request_user_input":
      return { activity: "question" }
    case "tools.list":
    case "tools.providers":
      return { activity: "tool", title: "listTools", target: firstString(input, ["group", "provider_id"]), resultKind: "list" }
    case "tools.search":
      return { activity: "tool", title: "searchTools", target: stringValue(input?.query), resultKind: "search" }
    case "tools.help":
      return { activity: "tool", title: "toolHelp", target: stringValue(input?.name) }
    case "tools.remove":
      return { activity: "tool", title: "removeTools", target: Array.isArray(input?.names) ? input.names.filter(name => typeof name === "string").join(", ") : "" }
    default:
      return null
  }
}

export function getToolProcessActivity(tool: ToolCallView): ToolProcessActivity {
  const { key } = invocation(tool, false)
  return operationFor(key, null)?.activity ?? "tool"
}

function genericInputSummary(tool: ToolCallView, input: JsonObject | null) {
  const operation = firstString(input, ["command", "cmd"])
  const target = firstString(input, ["query", "pattern", "url", "path", "source_path", "name", "environment_id", "session_id", "target", "conversation_id"])
  const structured = [operation, target === operation ? "" : target].filter(Boolean).join(" · ")
  if (structured) return inlineSummary(structured)
  const raw = tool.input.trim()
  return !input && raw && !raw.startsWith("{") ? inlineSummary(raw) : null
}

function resultSummary(kind: ResultKind | undefined, result: JsonObject | null, rawResult: unknown) {
  const parts: string[] = []
  if (kind === "terminal") {
    const exitCode = integer(result?.exit_code)
    const status = stringValue(result?.status)
    if (status === "running") parts.push(i18n.t("chat.agent.terminalRunning"))
    else if (status === "completed" && exitCode === null) parts.push(i18n.t("chat.agent.terminalCompleted"))
    else if (exitCode !== null) parts.push(`${i18n.t("chat.agent.exitCode")} ${exitCode}`)
    else if (status === "exited") parts.push(i18n.t("chat.agent.toolResults.missingExitCode"))
    if (status === "failed") parts.push(i18n.t("chat.agent.failed"))
    if (status === "timed_out") parts.push(i18n.t("chat.agent.terminalTimedOut"))
    if (status === "interrupted" || status === "cancelled") parts.push(i18n.t("chat.agent.terminalInterrupted"))
    if (status === "unknown") parts.push(i18n.t("chat.agent.toolResults.observationPending"))
    if (result?.recovery_action === "observe") parts.push(i18n.t("chat.agent.toolResults.observeAgain"))
    const failure = firstString(result, ["failure_reason", "error"])
    if (failure) parts.push(failure)
  }
  if (kind === "read") {
    const window = objectValue(result?.window) ?? result
    const start = integer(window?.start_line)
    const end = integer(window?.end_line)
    if (start !== null && end !== null && start >= 1 && end >= start) {
      parts.push(`${i18n.t("chat.agent.lineRange")} ${start}–${end}`)
    }
  }
  if (kind === "write") {
    const version = integer(result?.version_no)
    if (version !== null && version >= 1) parts.push(i18n.t("chat.agent.toolResults.version", { version }))
  }
  if (kind === "stat" && typeof result?.exists === "boolean") {
    parts.push(i18n.t(result.exists ? "chat.agent.toolResults.exists" : "chat.agent.toolResults.absent"))
  }
  if (kind === "list" || kind === "search") {
    const items = Array.isArray(rawResult) ? rawResult : result?.matches ?? result?.entries ?? result?.sessions
    if (Array.isArray(items)) parts.push(i18n.t("chat.agent.toolResults.returnedItems", { count: items.length }))
  }
  const window = objectValue(result?.window)
  if (result?.truncated === true || window?.truncated === true) parts.push(i18n.t("chat.agent.toolResults.truncated"))
  // A terminal cursor is an output byte position, not a directory page token.
  const nextPage = (kind === "list" || kind === "search") && typeof result?.next_cursor === "string" && result.next_cursor.trim()
  const readMore = kind === "read" && (
    (integer(window?.next_offset) ?? 0) > 0 || (integer(window?.next_line_byte_offset) ?? 0) > 0
  )
  if (nextPage || readMore) parts.push(i18n.t("chat.agent.toolResults.more"))
  return inlineSummary(parts.join(" · "))
}

function fileToolDetails(key: string, input: JsonObject | null, result: JsonObject | null, text: string): ToolDetail[] {
  switch (key) {
    case "read_file":
    case "workspace.read":
      return typeof result?.content === "string" ? [{
        label: i18n.t("chat.agent.toolResults.fileExcerpt"),
        content: result.content || i18n.t("chat.agent.toolResults.emptyExcerpt"),
      }] : []
    case "write_file":
    case "workspace.write":
      return typeof input?.content === "string" ? [{
        label: i18n.t("chat.agent.toolResults.writtenContent"),
        content: input.content || i18n.t("chat.agent.toolResults.emptyExcerpt"),
      }] : []
    case "workspace.edit":
      return typeof input?.old_text === "string" && typeof input.new_text === "string" ? [
        { label: i18n.t("chat.agent.toolResults.beforeEdit"), content: input.old_text },
        { label: i18n.t("chat.agent.toolResults.afterEdit"), content: input.new_text || i18n.t("chat.agent.toolResults.removedText") },
      ] : []
    case "apply_patch": {
      const patch = stringValue(input?.input)
      return patch ? [
        { label: i18n.t("chat.agent.toolResults.patch"), content: patch },
        ...(text.trim() ? [{ label: i18n.t("chat.agent.output"), content: text }] : []),
      ] : []
    }
    case "grep":
    case "workspace.search": {
      if (!Array.isArray(result?.matches)) return []
      const matches = result.matches.flatMap(match => {
        if (typeof match === "string") return [match]
        const row = objectValue(match)
        const path = stringValue(objectValue(row?.object)?.path)
        if (!path) return []
        return [[path, stringValue(row?.snippet)].filter(Boolean).join("\n")]
      })
      if (matches.length === 0 && result.matches.length > 0) return []
      return [{
        label: i18n.t("chat.agent.toolResults.matches"),
        content: matches.join(key === "grep" ? "\n" : "\n\n") || i18n.t("chat.agent.toolResults.noMatches"),
      }]
    }
    default:
      return []
  }
}

function discoveryPreview(key: string, result: JsonObject | null): ToolDetail | null {
  if (key === "tools.help") {
    const description = stringValue(result?.description).trim()
    return description ? { label: i18n.t("chat.agent.toolTitles.toolHelp"), content: description } : null
  }
  if (!["tools.search", "tools.list", "tools.providers"].includes(key) ||
      !Array.isArray(result?.matches) || result.matches.length > 32) return null
  const rows: string[] = []
  for (const match of result.matches) {
    const item = objectValue(match)
    const name = stringValue(item?.name).trim()
    if (!name) return null
    const provider = stringValue(item?.provider_id).trim()
    const description = stringValue(item?.description).trim()
    const title = provider && provider !== name ? `${name} · ${provider}` : name
    rows.push(description ? `${title}\n${description}` : title)
  }
  return {
    label: i18n.t("chat.agent.toolResults.matches"),
    content: rows.join("\n\n") || i18n.t("chat.agent.toolResults.noMatches"),
  }
}

function skillCatalog(result: unknown): ToolSkillEntry[] | null {
  const rows = Array.isArray(result) ? result : objectValue(result)?.matches
  if (!Array.isArray(rows)) return null
  const skills: ToolSkillEntry[] = []
  for (const item of rows) {
    const skill = objectValue(item)
    const name = stringValue(skill?.name).trim()
    if (!name || typeof skill?.description !== "string") return null
    skills.push({ name, description: skill.description.trim(), source: stringValue(skill.source), provider: stringValue(skill.provider_id) })
  }
  return skills
}

export function getToolCallPresentation(tool: ToolCallView) {
  const { name, key, input, payload } = invocation(tool, true)
  const operation = operationFor(key, input)
  const { result: rawResult, text } = invocationResult(key, payload, Boolean(operation?.title))
  const observation = objectValue(rawResult)
  const state = tool.operation?.status
  const result = operation?.resultKind === "terminal" && observation?.status === "running" && state &&
    ["completed", "failed", "timed_out", "cancelled"].includes(state)
    ? { ...observation, status: state } : observation
  const settled = ["succeeded", "failed", "cancelled"].includes(tool.status)
  const failed = tool.status === "failed" || tool.status === "cancelled"
  const confirmed = tool.status === "succeeded" && tool.settlementStatus !== "outcome_unknown" && tool.operation?.status !== "save_pending"
  const webKind = operation?.activity === "webSearch" ? "web_search" : operation?.activity === "webFetch" ? "web_fetch" : null
  const recordedWeb = settled && (webKind || !operation) ? parseWebToolResult(webKind ? rawResult ?? text : payload) : null
  const webResult = !webKind || webKind === recordedWeb?.kind ? recordedWeb : null
  const recordedWebTitle = webResult?.kind === "web_search" ? "webSearch" : "webFetch"
  const action: ToolOperation | null = operation?.title ? operation
    : webResult ? {
      title: recordedWebTitle,
      activity: recordedWebTitle,
      target: recordedWebTitle === "webSearch" ? webSearchQueries(input).join(" · ") : stringValue(input?.url),
    } : null
  const workspaceFile = confirmed ? workspaceToolFileReference(key, tool, result) : null
  const isDelegation = action?.title === "delegateAgent"
  const isSkill = key === "skills.read"
  const tasks = isDelegation ? delegationTasks(key, input) : []
  const taskLabels = tasks.map(task => task.title).filter(Boolean)
  const description = inlineSummary(taskLabels.join(" · ") || stringValue(input?.description))
  const isTerminalCommand = action?.resultKind === "terminal"
  const isTerminalList = key === "terminal.list"
  const terminalList = isTerminalList && Array.isArray(result?.sessions) ? result : null
  const showTerminalDetails = isTerminalCommand || (isTerminalList && !terminalList)
  const terminalListPending = isTerminalList && !terminalList && result?.status === "unknown"
  const command = isTerminalCommand
    ? firstString(key === "exec_command" ? input : null, ["command"]) || stringValue(result?.command)
    : ""
  const loadedSkill = isSkill && confirmed ? stringValue(result?.name) : ""
  const target = inlineSummary(isTerminalCommand ? command : isDelegation ? firstLine(tasks.find(task => task.content)?.content ?? "") : loadedSkill || action?.target || "")
  const preferPurpose = isTerminalCommand || isDelegation || Boolean(webKind)
  const displayTarget = preferPurpose ? description ?? target : target ?? description
  const label = action?.title ? i18n.t(`chat.agent.toolTitles.${action.title}`) : name
  const title = displayTarget ? i18n.t("chat.agent.toolTitles.actionTarget", { action: label, target: displayTarget }) : label
  const errorResult = failed ? parseJsonObject(text) ?? result : result
  const webError = webResult && "error" in webResult ? webToolErrorHint(webResult.code, webResult.error) : ""
  const error = webError || (failed
    ? firstString(errorResult, ["error", "failure_reason", "failure", "reason", "message"]) || text : ""
  )
  const webSummary = webResult && !("error" in webResult) && (
    webResult.kind === "web_search" ? i18n.t("chat.agent.web.sources", { count: webResult.results.length }) : webResult.title
  )
  const inboxOutcome = key === "wait_agent" && confirmed && result && Object.keys(result).length === 1
    && typeof result.timed_out === "boolean"
    ? i18n.t(result.timed_out ? "chat.agent.toolResults.inboxWaitTimedOut" : "chat.agent.toolResults.inboxInputPending")
    : null
  const sendStatus = key === "send_input" && confirmed ? stringValue(result?.status) : ""
  const sendOutcome = sendStatus === "running" || sendStatus === "pending_init"
    ? i18n.t("chat.agent.toolResults.delegationStatus.accepted")
    : sendStatus === "not_found" ? i18n.t("chat.agent.toolResults.delegationStatus.notFound") : delegationStatus(sendStatus)
  const outcome = webSummary || inboxOutcome || sendOutcome || (settled ? (
    terminalListPending
      ? i18n.t("chat.agent.toolResults.observationPending")
      : isDelegation && confirmed && result?.agent_id
        ? delegationStatus(result.status)
        : resultSummary(action?.resultKind, result, rawResult)
  ) : null)
  const fallback = action || description ? null : genericInputSummary(tool, input)
  const extraDescription = description === displayTarget ? null : description
  const summary = inlineSummary([extraDescription ?? fallback, inlineSummary(error) || outcome].filter(Boolean).join(" · "))
  const commandFailed = isTerminalCommand && settled && (
    ["failed", "timed_out", "interrupted", "cancelled"].includes(stringValue(result?.status)) ||
    (integer(result?.exit_code) !== null && result?.exit_code !== 0)
  )
  let details = confirmed ? fileToolDetails(key, input, result, text) : []
  if (webResult || !tool.output.trim()) {
    if (action?.activity === "webSearch") {
      const queries = webSearchQueries(input)
      if (queries.length) details = [{ label: i18n.t("chat.agent.web.queries"), content: queries.join("\n") }]
    }
    if (action?.activity === "webFetch" && description && target) {
      details = [{ label: i18n.t("chat.agent.web.requestedUrl"), content: stringValue(input?.url) }]
    }
  }
  if (isDelegation) details = delegationDetails(key, tasks, confirmed ? result : null, confirmed ? text : "", error)
  if (key === "send_input") {
    const message = [taskText(input?.message), ...taskItems(input?.items)].filter(Boolean).join("\n")
    if (message) details.push({ label: i18n.t("chat.agent.toolResults.agentInput"), content: message })
    if (error) details.push({ label: i18n.t("chat.agent.output"), content: error })
  }
  if (isSkill && confirmed && typeof result?.content === "string") {
    details = [{ label: i18n.t("chat.agent.toolResults.skillInstructions"), content: result.content }]
  }
  return {
    title,
    action: action || description ? {
      label, target: displayTarget, kind: action?.resultKind ?? action?.activity ?? "tool",
      ...(isTerminalCommand && description ? { targetIsDescription: true } : {}),
    } satisfies ToolCallAction : null,
    summary,
    details,
    discoveryPreview: confirmed ? discoveryPreview(key, result) : null,
    skillCatalog: key === "skills.list" && confirmed ? skillCatalog(rawResult) : null,
    workspaceFile,
    publishedFile: confirmed && key === "publish_sandbox_file" ? workspaceResultReference(tool) : null,
    webResult,
    statusLabel: webResult?.kind === "web_search" && "partial" in webResult && webResult.partial && confirmed
      ? i18n.t("chat.agent.web.partial") : undefined,
    summaryTone: failed || commandFailed || webError ? "error" as const : undefined,
    // A successful observation is not a successful process exit.
    successLabel: showTerminalDetails ? i18n.t("chat.agent.toolResults.returned") : undefined,
    terminalCommand: showTerminalDetails ? {
      command,
      cwd: stringValue(result?.cwd) || (key === "exec_command" ? stringValue(input?.cwd) : ""),
      result: terminalListPending ? { status: "unknown" } : result,
      legacyOutput: !failed && !result ? text : "",
      error,
    } satisfies TerminalCommandView : null,
    terminalList,
  }
}

export function getToolCallSummary(tool: ToolCallView) {
  return getToolCallPresentation(tool).summary
}

export function getToolCallTitle(tool: ToolCallView) {
  return getToolCallPresentation(tool).title
}
