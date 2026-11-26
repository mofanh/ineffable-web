import {
  createSandboxFileExecutionRequest,
  getSandboxExecutionSession,
  type SandboxFileOperation,
  type TerminalControlAction,
} from "@/lib/api/api-client"
import { getSessionAccessToken } from "@/lib/api/auth-session-runtime"
import { normalizeAppError } from "@/lib/app/api-errors"
import { i18n } from "@/lib/i18n/i18n"

type Info = { state: "running" | "exited" | "failed"; cols: number; rows: number; exitCode?: number }
type Frame = { type: "snapshot"; screen: string; info: Info } | { type: "output"; data: string }
export type TerminalState = {
  phase: "loading" | "connected" | "failed" | "disconnected" | "closed"
  writable: boolean
  info?: Info
  error?: string
  environment: { maxCols: number; maxRows: number; scrollback: number }
  render?: { revision: number; frame: Frame }
}
type Snapshot = {
  kind: "terminal"
  status: string
  output_tail: string
  next_cursor: number
  cursor_generation: number
  cursor_gap: boolean
  exit_code?: number
  tty: boolean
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

export class TerminalController {
  private state: TerminalState = {
    phase: "loading",
    writable: false,
    environment: { maxCols: 1000, maxRows: 1000, scrollback: 1500 },
  }
  private listeners = new Set<() => void>()
  private lifetime?: AbortController
  private controller = crypto.randomUUID()
  private cursor?: number
  private generation?: number
  private revision = 0
  private readReceipt?: string
  private queue: Promise<void> = Promise.resolve()
  private pendingInput = ""
  private flushing = false
  private wantedSize?: { rows: number; cols: number }
  private resizing = false
  private activeRead?: AbortSignal
  private heartbeat = 0
  private readonly loginSession: string | null
  private env: string
  private original: string
  constructor(loginSession: string | null, env: string, original: string) {
    this.loginSession = loginSession
    this.env = env
    this.original = original
  }
  private accessToken() {
    const token = getSessionAccessToken(this.loginSession)
    if (!token) throw Error(i18n.t("common.sessionExpired.signedOut"))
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
    const life = new AbortController()
    this.lifetime = life
    void this.observe(life.signal)
    return () => {
      life.abort()
      if (this.lifetime !== life) return
      this.pendingInput = ""
      this.wantedSize = undefined
      this.update({ writable: false })
      this.lifetime = undefined
    }
  }
  private async receipt(id: string, signal: AbortSignal) {
    for (let i = 0; i < 30; i++) {
      const view = await getSandboxExecutionSession(this.accessToken(), null, id, signal)
      signal.throwIfAborted()
      if (view.environment_id !== this.env || view.execution_session_id !== id)
        throw Error(i18n.t("sessionPanel.unavailable"))
      if (view.status === "completed") {
        const data = view.metadata_json?.result as Snapshot | undefined
        if (
          data?.kind !== "terminal" ||
          typeof data.output_tail !== "string" ||
          !Number.isSafeInteger(data.next_cursor)
        )
          throw Error(i18n.t("sessionPanel.unavailable"))
        return data
      }
      if (["failed", "interrupted", "recoverable_disconnected"].includes(view.status)) {
        // This observation has settled. A later read may resume at the same PTY cursor.
        if (this.readReceipt === id) this.readReceipt = undefined
        throw Error(view.failure_reason || view.status)
      }
      await sleep(Math.min(750, 80 * (i + 1)), signal)
    }
    throw Error(i18n.t("sessionPanel.pending"))
  }
  private async submit(op: SandboxFileOperation, signal: AbortSignal) {
    const response = await createSandboxFileExecutionRequest(
      this.accessToken(),
      null,
      { environment_id: this.env, operation: op },
      signal,
    )
    if (response.environment_id !== this.env || !response.execution_session_id)
      throw Error(i18n.t("sessionPanel.unavailable"))
    return response.execution_session_id
  }
  private apply(data: Snapshot) {
    let info: Info = this.state.info || { state: "running", rows: 32, cols: 120 }
    info = {
      ...info,
      state: data.status === "running" ? "running" : data.status === "exited" ? "exited" : "failed",
      exitCode: data.exit_code,
    }
    const reset = this.cursor === undefined || data.cursor_gap
    this.cursor = data.next_cursor
    this.generation = data.cursor_generation
    const render =
      reset || data.output_tail
        ? {
            revision: ++this.revision,
            frame: reset
              ? { type: "snapshot" as const, screen: data.output_tail, info }
              : { type: "output" as const, data: data.output_tail },
          }
        : this.state.render
    this.update({
      info,
      render,
      phase: "connected",
      writable: this.state.writable && info.state === "running",
      error: undefined,
    })
    return info.state === "running"
  }
  private async observe(signal: AbortSignal) {
    if (signal.aborted || this.activeRead === signal) return
    this.activeRead = signal
    try {
      if (this.cursor === undefined) {
        const first = await this.receipt(this.original, signal)
        signal.throwIfAborted()
        if (!this.apply(first)) return
      }
      let interval = 350
      while (!signal.aborted) {
        const read = this.readReceipt ?? await this.submit(
          {
            operation: "terminal_read",
            session_id: this.original,
            cursor: this.cursor,
            cursor_generation: this.generation,
            max_bytes: 16000,
            yield_time_ms: 300,
          },
          signal,
        )
        signal.throwIfAborted()
        this.readReceipt = read
        const next = await this.receipt(read, signal)
        signal.throwIfAborted()
        this.readReceipt = undefined
        if (!this.apply(next)) break
        if (this.state.writable && Date.now() - this.heartbeat > 18000) {
          this.heartbeat = Date.now()
          void this.control({ kind: "acquire", take_over: false })
        }
        interval = next.output_tail ? 350 : Math.min(3500, interval + 350)
        await sleep(interval, signal)
      }
    } catch (e) {
      if (!signal.aborted) this.fail(e)
    } finally {
      if (this.activeRead === signal) this.activeRead = undefined
    }
  }
  private fail(e: unknown) {
    const error = normalizeAppError(e)
    if (["unauthorized", "forbidden", "not_found"].includes(error.kind)) {
      this.cursor = undefined
      this.generation = undefined
      this.readReceipt = undefined
      this.update({ info: undefined, render: undefined })
    }
    this.update({ phase: "disconnected", writable: false, error: normalizeAppError(e).message })
  }
  refresh = () => {
    const signal = this.lifetime?.signal
    if (signal && !signal.aborted) void this.observe(signal)
  }
  connect = () => {
    if (this.state.phase === "disconnected" || this.state.phase === "failed") {
      this.refresh()
      return
    }
    if (this.state.phase === "connected" && this.state.info?.state === "running" && !this.state.writable)
      void this.control({ kind: "acquire", take_over: true })
  }
  private control(action: TerminalControlAction) {
    const signal = this.lifetime?.signal
    if (!signal || signal.aborted) return Promise.resolve()
    this.queue = this.queue
      .then(async () => {
        if (signal.aborted || (action.kind !== "acquire" && !this.state.writable)) return
        const id = await this.submit(
          { operation: "terminal_control", session_id: this.original, controller: this.controller, action },
          signal,
        )
        await this.receipt(id, signal)
        signal.throwIfAborted()
        this.heartbeat = Date.now()
        if (action.kind === "acquire") this.update({ phase: "connected", writable: true, error: undefined })
      })
      .catch((e) => {
        if (!signal.aborted) this.fail(e)
      })
    return this.queue
  }
  write = (data: string, gesture: boolean) => {
    if (!gesture || !this.state.writable) return
    if (new TextEncoder().encode(this.pendingInput + data).byteLength > 16384) {
      this.fail(Error(i18n.t("sessionPanel.inputLimit")))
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
      this.pendingInput = ""
      this.flushing = false
    })()
  }
  resize = (cols: number, rows: number) => {
    if (!this.state.writable || (cols === this.state.info?.cols && rows === this.state.info.rows)) return
    this.wantedSize = { cols, rows }
    if (this.resizing) return
    this.resizing = true
    void (async () => {
      while (this.wantedSize && this.state.writable) {
        const size = this.wantedSize
        this.wantedSize = undefined
        await this.control({ kind: "resize", ...size })
        if (this.state.writable && this.state.info) this.update({ info: { ...this.state.info, ...size } })
      }
      this.resizing = false
    })()
  }
  acknowledge = () => {}
  stop = async () => {
    const signal = this.lifetime?.signal
    if (!signal || signal.aborted) return
    try {
      const id = await this.submit({ operation: "terminal_stop", session_id: this.original }, signal)
      await this.receipt(id, signal)
      signal.throwIfAborted()
      this.refresh()
    } catch (e) {
      if (!signal.aborted) this.fail(e)
    }
  }
}
