import {
  createSandboxFileExecutionRequest,
  getSandboxExecutionSession,
  type SandboxFileOperation,
  type TerminalControlAction,
} from "@/lib/api/api-client"
import { getSessionAccessToken } from "@/lib/api/auth-session-runtime"
import { ApiRequestError } from "@/lib/app/api-errors"
import { i18n } from "@/lib/i18n/i18n"
import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"

type Size = { cols: number; rows: number }
type Info = Size & { state: "running" | "exited" | "failed"; exitCode?: number; endReason?: "stopped" | "timedOut" }
type Frame = { type: "snapshot"; screen: string; info: Info } | { type: "output"; data: string }
export type TerminalState = {
  phase: "loading" | "connecting" | "connected" | "failed" | "disconnected" | "closed"
  writable: boolean
  stopping: boolean
  info?: Info
  error?: string
  issue?: "missingTerminal"
  environment: { maxCols: number; maxRows: number; scrollback: number }
  render?: { revision: number; frame: Frame }
}
type Snapshot = {
  kind: "terminal"
  status: "running" | "exited" | "failed" | "timed_out" | "interrupted"
  stdout?: string
  output_tail: string
  cursor?: number
  next_cursor: number
  cursor_generation?: number
  cursor_gap?: boolean
  available_bytes?: number
  exit_code?: number
  tty?: boolean
}
const LEASE_REFRESH_MS = 18_000
const OUTPUT_BYTES = 16_000
const TERMINAL_STATES = new Set(["running", "exited", "failed", "timed_out", "interrupted"])

class MissingTerminal extends Error {}

function inaccessible(error: unknown) {
  return error instanceof MissingTerminal ||
    (error instanceof ApiRequestError && [401, 403, 404, 410].includes(error.status ?? 0))
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const stop = () => {
      clearTimeout(id)
      reject(signal.reason)
    }
    const id = setTimeout(() => {
      signal.removeEventListener("abort", stop)
      resolve()
    }, ms)
    signal.addEventListener("abort", stop, { once: true })
  })
}

function hasMoreOutput(data: Snapshot) {
  const bytes = data.next_cursor - (data.cursor ?? data.next_cursor)
  return bytes > 0 && bytes < (data.available_bytes ?? 0)
}

export class TerminalController {
  private state: TerminalState = {
    phase: "loading",
    writable: false,
    stopping: false,
    environment: { maxCols: 1000, maxRows: 1000, scrollback: 1500 },
  }
  private listeners = new Set<() => void>()
  private lifetime?: AbortController
  private visible = false
  private tty = false
  private readonly controller = crypto.randomUUID()
  private cursor?: number
  private generation?: number
  private revision = 0
  private pendingFrame?: { revision: number; resolve(): void }
  private readReceipt?: string
  private activeRead?: AbortSignal
  private queue: Promise<void> = Promise.resolve()
  private controlEpoch = 0
  private acquiredAt = 0
  private autoAcquire = false
  private acquiring = false
  private pendingInput = ""
  private flushing = false
  private wantedSize?: Size
  private resizing = false
  private sizeConfirmed = false
  private readonly loginSession: string | null
  private readonly conversation: string | null
  private readonly env: string
  private readonly original: string

  constructor(loginSession: string | null, conversation: string | null, env: string, original: string) {
    this.loginSession = loginSession
    this.conversation = conversation
    this.env = env
    this.original = original
  }

  private accessToken() {
    const token = getSessionAccessToken(this.loginSession)
    if (!token) throw new MissingTerminal()
    return token
  }
  getSnapshot = () => this.state
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  private update(change: Partial<TerminalState>) {
    this.state = { ...this.state, ...change }
    this.listeners.forEach((fn) => fn())
  }
  mount = () => {
    this.lifetime?.abort()
    const lifetime = new AbortController()
    this.lifetime = lifetime
    this.refresh()
    return () => {
      lifetime.abort()
      if (this.lifetime !== lifetime) return
      this.clearControl()
      this.lifetime = undefined
    }
  }
  setVisible(visible: boolean) {
    this.visible = visible
    if (!visible) {
      this.wantedSize = undefined
      return
    }
    // An idle, hidden view never renews the lease. Recheck it before accepting input again.
    if (this.state.writable && Date.now() - this.acquiredAt >= LEASE_REFRESH_MS) {
      this.clearControl()
      this.autoAcquire = true
      this.update({ writable: false })
    }
    if (this.state.phase !== "disconnected" && this.state.phase !== "failed") this.refresh()
  }
  private async receipt(id: string, signal: AbortSignal) {
    for (let i = 0; i < 30; i++) {
      const view = await getSandboxExecutionSession(this.accessToken(), null, id, signal)
      signal.throwIfAborted()
      const revoked = view.metadata_json?.provider_revocation as { native_terminal_unavailable?: boolean } | undefined
      if (view.environment_id !== this.env || view.execution_session_id !== id ||
        revoked?.native_terminal_unavailable === true) throw new MissingTerminal()
      if (view.status === "completed") {
        const data = view.metadata_json?.result as Snapshot | undefined
        if (data?.kind !== "terminal" || !TERMINAL_STATES.has(data.status) ||
          (typeof data.stdout !== "string" && typeof data.output_tail !== "string") ||
          !Number.isSafeInteger(data.next_cursor) || data.next_cursor < 0) throw new MissingTerminal()
        const ownTerminal = this.conversation !== null && view.metadata_json?.workbench_conversation === this.conversation
        return { data, ownTerminal }
      }
      if (["failed", "interrupted", "recoverable_disconnected"].includes(view.status)) {
        if (id === this.original && view.status !== "recoverable_disconnected") throw new MissingTerminal()
        if (this.readReceipt === id) this.readReceipt = undefined
        throw Error(view.status)
      }
      await sleep(Math.min(750, 80 * (i + 1)), signal)
    }
    throw Error(i18n.t("sessionPanel.pending"))
  }
  private async submit(operation: SandboxFileOperation, signal: AbortSignal) {
    const response = await createSandboxFileExecutionRequest(
      this.accessToken(), null, { environment_id: this.env, operation }, signal,
    )
    signal.throwIfAborted()
    if (response.environment_id !== this.env || !isWorkspaceResourceId(response.execution_session_id))
      throw new MissingTerminal()
    return response.execution_session_id
  }
  private async apply(data: Snapshot, signal: AbortSignal) {
    signal.throwIfAborted()
    const info: Info = {
      cols: this.state.info?.cols ?? 120,
      rows: this.state.info?.rows ?? 40,
      state: data.status === "running" ? "running" : data.status === "exited" ? "exited" : "failed",
      exitCode: data.exit_code,
      endReason: data.status === "timed_out" ? "timedOut" : data.status === "interrupted" ? "stopped" : undefined,
    }
    const running = info.state === "running"
    const more = hasMoreOutput(data)
    if (!running) this.clearControl()
    const change: Partial<TerminalState> = {
      info, phase: running || more ? "connected" : "closed",
      stopping: running && this.state.stopping,
      writable: running && this.state.writable,
      error: running ? this.state.error : undefined,
    }
    const output = data.stdout ?? data.output_tail
    const reset = this.cursor === undefined || data.cursor_gap || this.generation !== data.cursor_generation
    if (reset || output) {
      const frame: Frame = reset ? { type: "snapshot", screen: output, info } : { type: "output", data: output }
      const revision = ++this.revision
      // Keep one bounded frame in flight until the retained xterm has parsed it.
      await new Promise<void>(resolve => {
        const finish = () => {
          signal.removeEventListener("abort", finish)
          if (this.pendingFrame?.revision === revision) this.pendingFrame = undefined
          resolve()
        }
        this.pendingFrame = { revision, resolve: finish }
        signal.addEventListener("abort", finish, { once: true })
        this.update({ ...change, render: { revision, frame } })
      })
    } else this.update(change)
    signal.throwIfAborted()
    this.cursor = data.next_cursor
    this.generation = data.cursor_generation
    return running || more
  }
  acknowledge = (revision: number) => {
    if (this.pendingFrame?.revision === revision) this.pendingFrame.resolve()
  }
  private async observe(signal: AbortSignal) {
    this.activeRead = signal
    const closed = this.state.phase === "closed"
    try {
      if (closed) {
        // Reopening an exited screen rechecks access without polling the old process.
        await this.receipt(this.original, signal)
        return
      }
      if (this.cursor === undefined) {
        const first = await this.receipt(this.original, signal)
        this.tty = first.data.tty === true
        this.autoAcquire = first.ownTerminal && this.tty
        if (!await this.apply(first.data, signal)) return
      }
      let interval = 350
      while (this.visible && !signal.aborted) {
        if (this.autoAcquire || (this.state.writable && Date.now() - this.acquiredAt >= LEASE_REFRESH_MS))
          this.acquire(false)
        const read = this.readReceipt ?? await this.submit(
          {
            operation: "terminal_read",
            session_id: this.original,
            cursor: this.cursor,
            cursor_generation: this.generation,
            max_bytes: OUTPUT_BYTES,
            yield_time_ms: 300,
          },
          signal,
        )
        this.readReceipt = read
        const { data } = await this.receipt(read, signal)
        const follow = await this.apply(data, signal)
        this.readReceipt = undefined
        if (!follow || !this.visible) break
        if (hasMoreOutput(data)) continue
        interval = (data.stdout ?? data.output_tail) ? 350 : Math.min(3500, interval + 350)
        await sleep(interval, signal)
      }
    } catch (error) {
      if (!signal.aborted) {
        if (inaccessible(error)) this.markUnavailable()
        else if (!closed) {
          this.autoAcquire ||= this.state.writable
          this.clearControl()
          this.update({ phase: "disconnected", writable: false, stopping: false })
        }
      }
    } finally {
      if (this.activeRead === signal) this.activeRead = undefined
    }
  }
  private clearControl() {
    this.controlEpoch++
    this.pendingInput = ""
    this.wantedSize = undefined
    this.sizeConfirmed = false
  }
  private markUnavailable() {
    this.lifetime?.abort()
    this.clearControl()
    this.update({
      phase: "failed", issue: "missingTerminal", info: undefined, render: undefined,
      error: undefined, writable: false, stopping: false,
    })
  }
  refresh = () => {
    const signal = this.lifetime?.signal
    if (!this.visible || !signal || signal.aborted || this.activeRead === signal || this.state.issue) return
    if (this.state.phase === "disconnected")
      this.update({ phase: this.state.info ? "connecting" : "loading", error: undefined })
    void this.observe(signal)
  }
  connect = () => {
    if (!this.visible) return
    if (this.state.phase === "disconnected") this.refresh()
    else if (!this.state.writable) this.acquire(true)
  }
  private acquire(takeOver: boolean) {
    if (this.state.phase !== "connected" || this.acquiring || this.state.info?.state !== "running" || this.state.stopping) return
    this.acquiring = true
    this.autoAcquire = false
    void this.control({ kind: "acquire", take_over: takeOver }).finally(() => { this.acquiring = false })
  }
  private control(action: TerminalControlAction) {
    const signal = this.lifetime?.signal
    if (!signal || signal.aborted) return Promise.resolve()
    const epoch = this.controlEpoch
    const current = () => !signal.aborted && epoch === this.controlEpoch &&
      this.state.phase === "connected" && this.state.info?.state === "running" && !this.state.stopping
    this.queue = this.queue.then(async () => {
      if (!current() || (action.kind !== "acquire" && !this.state.writable)) return
      if (!this.visible && (action.kind === "resize" || action.kind === "acquire")) return
      const startedAt = Date.now()
      const id = await this.submit(
        { operation: "terminal_control", session_id: this.original, controller: this.controller, action },
        signal,
      )
      const { data } = await this.receipt(id, signal)
      if (!current() || data.status !== "running") return
      this.acquiredAt = startedAt
      if (action.kind === "acquire") this.update({ writable: true, error: undefined })
      if (action.kind === "resize" && this.state.info) {
        this.sizeConfirmed = true
        this.update({ info: { ...this.state.info, cols: action.cols, rows: action.rows } })
      }
    }).catch(error => {
      if (signal.aborted) return
      if (inaccessible(error)) this.markUnavailable()
      else if (current()) {
        this.clearControl()
        this.update({
          writable: false,
          error: action.kind === "acquire" && !action.take_over ? undefined
            : i18n.t(action.kind === "input" ? "terminalView.inputUnconfirmed" : "terminalView.controlUnavailable"),
        })
      }
    })
    return this.queue
  }
  write = (data: string, gesture: boolean) => {
    if (!gesture || !this.visible || !this.state.writable) return
    if (new TextEncoder().encode(this.pendingInput + data).byteLength > 16384) {
      this.update({ error: i18n.t("sessionPanel.inputLimit") })
      return
    }
    this.pendingInput += data
    if (this.flushing) return
    this.flushing = true
    void (async () => {
      while (this.pendingInput && this.state.writable) {
        const chars = this.pendingInput
        this.pendingInput = ""
        await this.control({ kind: "input", chars })
      }
      this.flushing = false
    })()
  }
  resize = (cols: number, rows: number) => {
    if (!this.visible || !this.tty || !this.state.writable) return
    this.wantedSize = { cols, rows }
    if (this.resizing) return
    this.resizing = true
    void (async () => {
      while (this.wantedSize && this.state.writable) {
        const size = this.wantedSize
        this.wantedSize = undefined
        if (!this.sizeConfirmed || size.cols !== this.state.info?.cols || size.rows !== this.state.info?.rows)
          await this.control({ kind: "resize", ...size })
      }
      this.resizing = false
    })()
  }
  stop = async () => {
    const signal = this.lifetime?.signal
    if (!this.visible || !signal || signal.aborted || this.state.phase !== "connected" ||
      this.state.info?.state !== "running" || this.state.stopping) return
    this.autoAcquire = false
    this.clearControl()
    this.update({ stopping: true, writable: false, error: undefined })
    try {
      await this.queue
      if (signal.aborted || this.state.info?.state !== "running" || !this.state.stopping) return
      const id = await this.submit({ operation: "terminal_stop", session_id: this.original }, signal)
      await this.receipt(id, signal)
      this.refresh()
    } catch (error) {
      if (signal.aborted) return
      if (inaccessible(error)) this.markUnavailable()
      else this.update({ stopping: false, error: i18n.t("terminalView.stopUnconfirmed") })
    }
  }
}
