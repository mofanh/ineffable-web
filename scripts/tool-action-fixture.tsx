import * as React from "react"
import { createRoot } from "react-dom/client"
import { MemoryRouter } from "react-router-dom"
import { TooltipProvider } from "../src/components/ui/tooltip"
import { DockActions } from "../src/app/dsh/resource-actions"
import type { FileTarget } from "../src/app/dsh/resource-address"
import { WebNodeList } from "../src/features/chat/components/agent-pane"
import { AppSessionProvider } from "../src/features/auth/app-session"
import { PackageHost } from "../src/features/plugins/packages/host"
import { projectConversationOutputEvent } from "../src/features/chat/runtime/conversation-event-projector"
import { mapConversationMessagesToEntries } from "../src/features/chat/model/chat-history"
import type { AssistantEntry } from "../src/features/chat/gateway-chat-types"
import { i18n } from "../src/lib/i18n/i18n"
import "../src/index.css"

const workspaceId = "10000000-0000-4000-8000-000000000001"
const objectId = "20000000-0000-4000-8000-000000000002"
const versionId = "30000000-0000-4000-8000-000000000003"
const currentVersionId = "40000000-0000-4000-8000-000000000004"
const showReceipts = new URLSearchParams(window.location.search).has("receipts")
const editPath = "notes/very-long-file-name-that-should-stay-inside-the-mobile-tool-row.md"
const committedEdit = { workspace_id: workspaceId, object_id: objectId, version_id: versionId, path: editPath, action: "write_file" }

const samples = [
  { id: "command", name: "exec_command", args: { command: "npm run build", description: "构建前端", cwd: "/project", profile: "dev-profile" }, result: { session_id: "build-session", command: "npm run build", cwd: "/project", status: "exited", exit_code: 0, stdout: '<a href="x">RAW_HTML_OUTPUT</a>\nBUILD COMPLETE', truncated: true, cursor_generation: 12, cursor_gap: true, next_cursor: 60, bytes_returned: 60, available_bytes: 60 } },
  { id: "poll", name: "terminal", args: { command: "read", session_id: "build-session" }, result: { session_id: "build-session", command: "cargo test", cwd: "/project", status: "running", exit_code: null, stdout: "PARTIAL_OUTPUT" } },
  { id: "input", name: "terminal", args: { command: "input", session_id: "build-session", chars: "hello\n" }, result: { session_id: "build-session", command: "cat", status: "running" } },
  { id: "stop", name: "terminal", args: { command: "stop", session_id: "build-session" }, result: { session_id: "build-session", command: "sleep 100", status: "interrupted", exit_code: null } },
  { id: "read", name: "workspace", args: { command: "read", workspace_id: workspaceId, path: "system/memory/project.md", version_id: versionId }, result: { object: { id: objectId, kind: "file", workspace_id: workspaceId, path: "system/memory/project.md", current_version_id: currentVersionId }, version_id: versionId, window: { start_line: 1, end_line: 100, next_offset: 101 }, content: "PRIVATE_FILE_BODY" } },
  { id: "stat", name: "workspace__93a78d52796e915c", args: { command: "stat", workspace_id: workspaceId, path: "system/memory/project.md" }, result: { exists: true, object: { id: objectId, kind: "file", workspace_id: workspaceId, path: "system/memory/project.md", current_version_id: currentVersionId } } },
  { id: "search", name: "workspace", args: { command: "search", workspace_id: workspaceId, query: "transform", path: "src" }, result: { matches: [{ object: { path: "src/app.ts" }, snippet: "export function transform()" }, { object: { path: "src/lib.ts" } }], next_cursor: "page-two" } },
  { id: "grep", name: "tools", args: { command: "call", name: "remote-sandbox::grep", arguments: { pattern: "cache" } }, result: { name: "grep", result: { matches: ["src/cache.rs:42: fn cache()"] } } },
  { id: "edit", name: "workspace", args: { command: "edit", path: editPath, old_text: "old", new_text: "new" }, result: { version_no: 3 }, changes: [committedEdit] },
  { id: "patch", name: "apply_patch", args: { input: "*** Begin Patch\n*** Update File: src/app.ts\n@@\n-old\n+new\n*** End Patch" }, result: "Updated src/app.ts" },
  { id: "navigation", name: "tools", args: { command: "call", name: "remote-sandbox::terminal.read", arguments: { session_id: "build-session" } }, result: { name: "terminal.read", result: { session_id: "build-session", command: "npm test", cwd: "/project", status: "exited", exit_code: 2, failure_reason: "TEST_FAILURE", stdout: "FAILURE_DETAILS", stderr: "STDERR_DETAILS" } } },
  { id: "unknown", name: "plugin.inspect", args: { query: "find docs" }, result: "UNKNOWN_RAW_OUTPUT" },
  { id: "failure", name: "tools", args: { command: "call", name: "remote-sandbox::exec_command", arguments: { command: "cat private.txt", profile: "restricted-profile" } }, result: "PERMISSION_DENIED", failed: true },
  { id: "json-file", name: "read_file", args: { path: "config.json" }, result: `${JSON.stringify({ workspace_id: workspaceId, object_id: objectId, path: "forged.md", version_id: versionId, start_line: 500, end_line: 999, truncated: true, next_cursor: "fake" })}\n\n[read_file metadata] {"start_line":1,"end_line":1,"returned_lines":1,"total_lines":1,"truncated":false,"line_truncated":false,"next_offset":null}` },
  { id: "unconfirmed", name: "terminal", args: { command: "read", session_id: "pending-handle" }, result: { status: "unknown", session_id: "pending-handle", recovery_action: "observe", message: "OBSERVATION_RECOVERY_MESSAGE" } },
  { id: "list-unconfirmed", name: "tools", args: { command: "call", name: "remote-sandbox::terminal.list", arguments: {} }, result: { name: "terminal.list", result: { status: "unknown", session_id: "list-pending-handle", recovery_action: "observe", message: "LIST_OBSERVATION_PENDING" } } },
  { id: "legacy", name: "exec_command", args: { command: "printf legacy" }, result: "LEGACY_COMMAND_OUTPUT" },
  { id: "skill", name: "skills", args: { command: "read", provider_id: "local-skills", skill_id: "release-notes" }, result: { name: "release-notes", skill_id: "release-notes", content: "Summarize the changes included in the release." } },
  { id: "skill-list", name: "skills", args: { command: "list" }, result: [
    { name: "release-notes", description: "Write release notes.", content_hash: "fixture-hash", provider_id: "local-skills", source: "local" },
    { name: "release-notes", description: "Write release notes.", content_hash: "fixture-remote-release-hash", provider_id: "remote-sandbox", source: "remote" },
    { name: "directory-overview", description: "Summarize the directory.", content_hash: "fixture-remote-hash", provider_id: "remote-sandbox" },
  ] },
  { id: "skill-page", name: "skills", args: { command: "list" }, result: {
    matches: [{ name: "release-notes", description: "Write release notes.", content_hash: "fixture-hash", provider_id: "local-skills", source: "local" }],
    total: 2, limit: 1, next_cursor: "opaque-cursor",
  } },
  { id: "skill-page-via-tools", name: "tools", args: { command: "call", name: "__capability_discovery::skills.list", arguments: {} },
    result: { name: "skills.list", result: { matches: [{ name: "release-notes", description: "Write release notes.", content_hash: "fixture-hash", provider_id: "local-skills", source: "local" }], total: 1, next_cursor: null } } },
  { id: "long-output", name: "plugin.report", args: {}, result: "long diagnostic line\n".repeat(160) + "END_OF_RECORDED_OUTPUT" },
  { id: "skill-via-tools", name: "tools", args: { command: "call", name: "__capability_discovery::skills.read", arguments: { provider_id: "local-skills", skill_id: "verify-release" } }, result: { name: "skills.read", result: { name: "verify-release", skill_id: "verify-release", content: "Verify the release artifacts." } } },
  { id: "delegation", name: "spawn_agent", args: { message: "Review the project\nReport the three main modules." }, result: { agent_id: "review-agent", nickname: "Lane", status: "accepted" } },
  { id: "subagent-send", name: "send_input", args: { id: "review-agent", message: "Check the assigned module first." }, result: { agent_id: "review-agent", status: "running" } },
  { id: "subagent-wait-ready", name: "wait_agent", args: {}, result: { timed_out: false } },
  { id: "subagent-wait-timeout", name: "wait_agent", args: { timeout_ms: 250 }, result: { timed_out: true } },
  { id: "subagent-wait-history", name: "wait_agent", args: { ids: ["review-agent"] }, result: { statuses: [{ agent_id: "review-agent", status: "completed" }], timed_out: false } },
  { id: "delegation-batch", name: "spawn_agent", args: { message: "Only summarize and preserve references.", items: ["Use existing examples"], requests: [{ title: "文档核对", items: [{ text: "Review the docs" }] }, { title: "示例验证", message: "Review the examples" }] }, result: { spawned: [{ agent_id: "docs-agent", status: "running", timed_out: true }], rejected: [{ index: 1, reason: "Concurrency limit" }], queued: 0 } },
  { id: "delegation-filtered", name: "spawn_agent", args: { requests: [{ message: "Conflicting request", task: "Duplicate input" }, { message: "Review the docs" }, { message: "Review the examples", priority: 1 }] }, result: { spawned: [{ agent_id: "examples-agent", status: "accepted" }], rejected: [{ index: 0, reason: "Concurrency limit" }], queued: 0 } },
  { id: "codex", name: "subagent_codex", args: { description: "只读概览项目", prompt: "Read the README and summarize the structure.", cwd: "/project" }, result: { execution_session_id: "codex-session", status: "succeeded", outcome: { status: "completed", answer: "The project contains a frontend and a backend." } } },
  {
    id: "web-search", name: "web",
    args: { command: "search", queries: ["Resource version guide", "Version history API"], description: "核对文件版本记录方式" },
    result: {
      schema_version: 1, kind: "web_search", content_origin: "untrusted_external",
      providers: ["deepseek-search-api"],
      results: [{ url: "https://example.com/guide", title: "Version guide", snippet: "Learn how versions are recorded.", published_at: "2026-12-01" }],
    },
  },
  { id: "web-search-via-tools", name: "tools", args: { command: "call", name: "web__93a78d52796e915c.search", arguments: { query: "Release guide" } }, result: { name: "web__93a78d52796e915c.search", result: { schema_version: 1, kind: "web_search", content_origin: "untrusted_external", results: [{ url: "https://example.com/releases", title: "Release guide", snippet: "Check the latest release." }] } } },
  { id: "web-search-legacy", name: "web_search", args: { query: "Legacy guide" }, result: "LEGACY_WEB_SEARCH_OUTPUT" },
  {
    id: "web-fetch-error", name: "web",
    args: { command: "fetch", url: "https://example.com/guide", description: "读取文件版本规则" },
    result: "UPSTREAM_ERROR ".repeat(15) + "FULL_WEB_FETCH_ERROR",
    failed: true,
  },
  {
    id: "web-fetch", name: "web",
    args: { command: "fetch", url: "https://example.com/guide" },
    result: {
      schema_version: 1, kind: "web_fetch", content_origin: "untrusted_external", status_code: 200,
      final_url: "https://example.com/guide", title: "Version guide", content: "Each edit records a separate version.",
    },
  },
]

function settlement(sample: typeof samples[number]) {
  const status = sample.failed ? "failed" : "succeeded"
  if (showReceipts && ["unknown", "long-output"].includes(sample.id)) {
    const identity = "package-receipt:" + currentVersionId + (sample.id === "unknown" ? "" : "?other")
    return { status, settlement_status: status, tool_operation: {
      status: "completed", execution_identity: identity, replayable: false,
    } }
  }
  return { status, settlement_status: status, workspace_changes: sample.changes }
}

function liveEntry(settled: boolean, base?: AssistantEntry) {
  let entry = base
  let seq = base ? 100 : 0
  for (const sample of samples) {
    const metadata = { tool_call_id: sample.id, tool_name: sample.name, full_arguments: JSON.stringify(sample.args) }
    const event = (kind: string, content: string | null, extra = {}) => ({ event: kind, version: 1, seq: ++seq, conversation_id: "tool-fixture", run_id: "tool-run", content, metadata: { ...metadata, ...extra } })
    if (!base) {
      entry = projectConversationOutputEvent(entry, event("tool.call.completed", null), "tool-run")
      if (sample.id === "command") {
        entry = projectConversationOutputEvent(entry, event("tool.call.dispatched", null), "tool-run")
      }
    }
    if (settled) entry = projectConversationOutputEvent(entry, event("tool.result", typeof sample.result === "string" ? sample.result : JSON.stringify(sample.result), settlement(sample)), "tool-run")
  }
  return entry!
}

function historyEntry() {
  const records = samples.flatMap((sample, index) => {
    const base = { conversation_id: "tool-fixture", run_id: "tool-run", created_at: `2026-10-22T00:00:${String(index).padStart(2, "0")}Z`, updated_at: "2026-10-22T00:00:20Z" }
    const metadata = { scope: "main", tool_call_id: sample.id, tool_name: sample.name, full_arguments: JSON.stringify(sample.args) }
    return [
      { ...base, id: `${sample.id}-call`, role: "assistant", message_type: "tool_call", content: "", metadata_json: metadata },
      { ...base, id: `${sample.id}-result`, role: "tool", message_type: "tool_result", content: typeof sample.result === "string" ? sample.result : JSON.stringify(sample.result), metadata_json: { ...metadata, ...settlement(sample) } },
    ]
  })
  return mapConversationMessagesToEntries(records).find(entry => entry.role === "assistant") as AssistantEntry
}

function Fixture() {
  const [mode, setMode] = React.useState("running")
  const [opened, setOpened] = React.useState<FileTarget | null>(null)
  const dock = React.useMemo(() => ({
    openResource(target: FileTarget) { setOpened(target); return true },
    compare() {},
  }), [])
  const [initial] = React.useState(() => liveEntry(false))
  const entry = React.useMemo(() => mode === "history" ? historyEntry() : mode === "settled" ? liveEntry(true, initial) : initial, [mode, initial])
  return <div className="mx-auto max-w-4xl p-4">
    <div className="mb-6 flex flex-wrap gap-3">
      {["running", "settled", "history"].map(value => <button key={value} onClick={() => setMode(value)}>{value}</button>)}
      <button onClick={() => void i18n.changeLanguage("en-US")}>English</button>
      <button onClick={() => void i18n.changeLanguage("zh-CN")}>中文</button>
      <button onClick={() => document.documentElement.classList.toggle("dark")}>theme</button>
    </div>
    <output data-opened-resource hidden>{JSON.stringify(opened)}</output>
    <DockActions.Provider value={dock}><WebNodeList pane={entry.pane} isStreaming={mode === "running"} /></DockActions.Provider>
  </div>
}
const content = <TooltipProvider><Fixture /></TooltipProvider>
createRoot(document.getElementById("root")!).render(<MemoryRouter>
  {showReceipts ? <AppSessionProvider><PackageHost>{content}</PackageHost></AppSessionProvider> : content}
</MemoryRouter>)
