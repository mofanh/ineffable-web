import type { ToolCallView } from "@/features/chat/chat-pane-state"
import { objectValue, parseJsonObject, stringValue } from "./chat-parsing"
import { parseLeadingJsonObject, parsePartialJsonObject } from "./leading-json-object"
import { i18n } from "@/lib/i18n/i18n"
import type { resources } from "@/lib/i18n/resources"

type JsonObject = Record<string, unknown>
type ResultKind = "terminal" | "read" | "write" | "list" | "search" | "stat"
type ToolTitle = keyof typeof resources["zh-CN"]["translation"]["chat"]["agent"]["toolTitles"]
export type ToolProcessActivity = ResultKind | "image" | "edit" | "webSearch" | "webFetch" | "subagent" | "question" | "tool"
type ToolOperation = { activity: ToolProcessActivity; title?: ToolTitle; target?: string; resultKind?: ResultKind }
export type ToolCallAction = { label: string; target: string | null; kind: ResultKind | "tool"; targetIsDescription?: boolean }

export type TerminalCommandView = {
  command: string
  cwd: string
  result: JsonObject | null
  legacyOutput: string
  error: string
}

const TOOL_SUMMARY_MAX_LENGTH = 140
const SANDBOX_CAPABILITY_PREFIX = "remote-sandbox::"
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
function fileWindow(output: unknown): JsonObject | null {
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
  return metadata
}

// Display projection only: this never resolves aliases or executes a tool.
// Current qualified operations work in direct and tools.call records alike.
function usesCommand(name: string) {
  return name === "workspace" || name === "terminal" || name === "tools"
}

function invocation(tool: ToolCallView, readArguments: boolean) {
  let name = tool.name
  let input = readArguments || usesCommand(name)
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
      // Built-in Sandbox capability IDs use the operation name. This labels
      // the request before settlement, with status still driven by tool events.
      const operation = name.startsWith(SANDBOX_CAPABILITY_PREFIX)
        ? name.slice(SANDBOX_CAPABILITY_PREFIX.length)
        : name.toLowerCase()
      if (operationFor(operation, input)?.activity === "terminal") name = operation
    }
  }
  const command = stringValue(input?.command).trim()
  const key = usesCommand(name) && command ? `${name}.${command}` : name
  return { name, key, input, payload }
}

function invocationResult(key: string, payload: unknown, knownAction: boolean) {
  const text = typeof payload === "string" ? payload : ""
  if (key === "read_file") {
    const window = fileWindow(payload)
    return { result: window ? { window } : null, text }
  }
  if (!knownAction || key === "write_file" || key === "apply_patch") return { result: null, text }
  return typeof payload === "string" ? unwrapResult(payload) : { result: payload, text: "" }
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
      return { activity: "webSearch" }
    case "web.fetch":
      return { activity: "webFetch" }
    case "spawn_agent":
    case "wait_agent":
    case "send_input":
    case "close_agent":
    case "resume_agent":
    case "agent_stats":
    case "fanout_wait":
    case "conversation.delegate":
    case "conversation.agents":
    case "conversation.read_agent":
    case "conversation.send_agent":
    case "conversation.close_agent":
    case "subagent_codex":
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
    else if (exitCode !== null) parts.push(`${i18n.t("chat.agent.exitCode")} ${exitCode}`)
    else if (status === "exited") parts.push(i18n.t("chat.agent.toolResults.missingExitCode"))
    if (status === "failed") parts.push(i18n.t("chat.agent.failed"))
    if (status === "timed_out") parts.push(i18n.t("chat.agent.terminalTimedOut"))
    if (status === "interrupted") parts.push(i18n.t("chat.agent.terminalInterrupted"))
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

export function getToolCallPresentation(tool: ToolCallView) {
  const { name, key, input, payload } = invocation(tool, true)
  const operation = operationFor(key, input)
  const action = operation?.title ? operation : null
  const { result: rawResult, text } = invocationResult(key, payload, Boolean(action))
  const result = objectValue(rawResult)
  const description = inlineSummary(stringValue(input?.description))
  const isTerminalCommand = action?.resultKind === "terminal"
  const isTerminalList = key === "terminal.list"
  const terminalList = isTerminalList && Array.isArray(result?.sessions) ? result : null
  const showTerminalDetails = isTerminalCommand || (isTerminalList && !terminalList)
  const terminalListPending = isTerminalList && !terminalList && result?.status === "unknown"
  const command = isTerminalCommand
    ? firstString(key === "exec_command" ? input : null, ["command"]) || stringValue(result?.command)
    : ""
  const target = inlineSummary(isTerminalCommand ? command : action?.target ?? "")
  const displayTarget = isTerminalCommand ? description ?? target : target ?? description
  const label = action?.title ? i18n.t(`chat.agent.toolTitles.${action.title}`) : name
  const title = displayTarget ? i18n.t("chat.agent.toolTitles.actionTarget", { action: label, target: displayTarget }) : label
  const settled = ["succeeded", "failed", "cancelled"].includes(tool.status)
  const failed = tool.status === "failed" || tool.status === "cancelled"
  const errorResult = failed ? parseJsonObject(text) ?? result : result
  const error = failed
    ? firstString(errorResult, ["error", "failure_reason", "failure", "reason", "message"]) || text : ""
  const outcome = settled ? (
    terminalListPending
      ? i18n.t("chat.agent.toolResults.observationPending")
      : resultSummary(action?.resultKind, result, rawResult)
  ) : null
  const fallback = action || description ? null : genericInputSummary(tool, input)
  const extraDescription = description === displayTarget ? null : description
  const summary = inlineSummary([extraDescription ?? fallback, inlineSummary(error) || outcome].filter(Boolean).join(" · "))
  const commandFailed = isTerminalCommand && settled && (
    ["failed", "timed_out", "interrupted"].includes(stringValue(result?.status)) ||
    (integer(result?.exit_code) !== null && result?.exit_code !== 0)
  )
  return {
    title,
    action: action || description ? {
      label, target: displayTarget, kind: action?.resultKind ?? "tool",
      ...(isTerminalCommand && description ? { targetIsDescription: true } : {}),
    } satisfies ToolCallAction : null,
    summary,
    summaryTone: failed || commandFailed ? "error" as const : undefined,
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
