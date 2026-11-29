import {
  createSandboxFileExecutionRequest,
  getSandboxExecutionSession,
  type TerminalControlAction,
} from "@/lib/api/api-client"
import { getSessionAccessToken } from "@/lib/api/auth-session-runtime"
import { ApiRequestError } from "@/lib/app/api-errors"
import { i18n } from "@/lib/i18n/i18n"
import { isWorkspaceResourceId } from "@/lib/workspace-file-reference"
import {
  openTerminalSocket, parseTerminalFrame, requestTerminalTicket,
  type TerminalObservation, type TerminalOutput, type TerminalPosition, type TerminalSnapshot,
} from "./sandbox-terminal-stream"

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

type Connection = {
  abort: AbortController
  socket?: WebSocket
  deadline?: ReturnType<typeof setTimeout>
  renewal?: ReturnType<typeof setInterval>
  acquiredAt: number
  autoAcquire: boolean
  takeOver: boolean
  fallback?: TerminalSnapshot
  controlSequence: number
  outputSequence: number
  control?: TerminalControlAction
}

const LIMIT_BYTES = 16_384
const LEASE_REFRESH_MS = 18_000
const RESPONSE_TIMEOUT_MS = 8_000
const encoder = new TextEncoder()
const decoder = new TextDecoder("utf-8", { fatal: true })

function initialState(): TerminalState {
  return {
    phase: "loading", writable: false, stopping: false,
    info: undefined, render: undefined, error: undefined, issue: undefined,
    environment: { maxCols: 1000, maxRows: 1000, scrollback: 1500 },
  }
}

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

function terminalInfo(data: TerminalObservation): Info {
  return {
    cols: data.cols,
    rows: data.rows,
    state: data.status === "running" ? "running" : data.status === "exited" ? "exited" : "failed",
    exitCode: data.exit_code ?? undefined,
    endReason: data.status === "timed_out" ? "timedOut" : data.status === "interrupted" ? "stopped" : undefined,
  }
}

export class TerminalController {
  private state = initialState()
  private listeners = new Set<() => void>()
  private lifetime?: AbortController
  private connection?: Connection
  private visible = false
  private confirmedStart = false
  private settled = false
  private reauthenticating = false
  private hadControl = false
  private tty = false
  private position?: TerminalPosition
  private revision = 0
  private pendingRender?: { revision: number; done(): void }
  private pendingInput = ""
  private wantedSize?: Size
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
    return () => { this.listeners.delete(fn) }
  }
  private update(change: Partial<TerminalState>) {
    this.state = { ...this.state, ...change }
    this.listeners.forEach(fn => fn())
  }

  mount = () => {
    const lifetime = new AbortController()
    this.lifetime = lifetime
    this.refresh()
    return () => {
      lifetime.abort()
      if (this.lifetime !== lifetime) return
      this.lifetime = undefined
      this.detach()
      this.pendingRender = undefined
      this.position = undefined
      this.settled = false
      this.update(initialState())
    }
  }

  setVisible(visible: boolean) {
    this.visible = visible
    if (!visible) {
      const unconfirmed = this.connection?.control?.kind === "input" || this.pendingInput.length > 0
      this.detach()
      if (this.state.writable || unconfirmed) {
        this.update({ writable: false, ...(unconfirmed && { error: i18n.t("terminalView.inputUnconfirmed") }) })
      }
    } else this.refresh()
  }

  private clearQueue() {
    this.pendingInput = ""
    this.wantedSize = undefined
  }

  private detach() {
    const current = this.connection
    this.connection = undefined
    current?.abort.abort()
    clearTimeout(current?.deadline)
    clearInterval(current?.renewal)
    current?.socket?.close()
    this.clearQueue()
  }

  private markUnavailable() {
    this.detach()
    this.pendingRender = undefined
    this.update({
      phase: "failed", issue: "missingTerminal", info: undefined, render: undefined,
      writable: false, stopping: false, error: undefined,
    })
  }

  private disconnected(connection: Connection) {
    if (this.connection !== connection) return
    const unconfirmed = connection.control?.kind === "input" || this.pendingInput.length > 0
    this.detach()
    this.update({
      phase: this.settled ? "closed" : "disconnected", writable: false, stopping: false,
      error: unconfirmed ? i18n.t("terminalView.inputUnconfirmed") : this.state.error,
    })
  }

  private async receipt(id: string, signal: AbortSignal) {
    for (let i = 0; i < 30; i++) {
      const view = await getSandboxExecutionSession(this.accessToken(), null, id, signal)
      signal.throwIfAborted()
      const revoked = view.metadata_json?.provider_revocation as { native_terminal_unavailable?: boolean } | undefined
      const terminal = (view.metadata_json?.result as { kind?: string } | undefined)?.kind === "terminal"
      if (view.environment_id !== this.env || view.execution_session_id !== id) throw new MissingTerminal()
      // Reauthorization on attach distinguishes committed history from a revoked running process.
      if (view.status === "completed" || (id === this.original && revoked?.native_terminal_unavailable === true)) {
        if (!terminal)
          throw new MissingTerminal()
        return
      }
      if (["failed", "interrupted", "recoverable_disconnected"].includes(view.status)) {
        if (id === this.original && view.status !== "recoverable_disconnected") throw new MissingTerminal()
        throw Error(view.status)
      }
      await sleep(Math.min(750, 80 * (i + 1)), signal)
    }
    throw Error(i18n.t("sessionPanel.pending"))
  }

  refresh = () => {
    if (!this.visible || !this.lifetime || this.connection || this.pendingRender || this.state.issue) return
    const connection: Connection = {
      abort: new AbortController(), acquiredAt: 0, autoAcquire: false, takeOver: false,
      controlSequence: 0, outputSequence: 0,
    }
    this.connection = connection
    if (!this.settled) this.update({ phase: this.state.info ? "connecting" : "loading", writable: false })
    void this.attach(connection)
  }

  private async attach(connection: Connection) {
    const signal = connection.abort.signal
    try {
      if (!this.loginSession || !this.conversation) throw new MissingTerminal()
      if (!this.confirmedStart) {
        await this.receipt(this.original, signal)
        signal.throwIfAborted()
        this.confirmedStart = true
      }
      this.expectResponse(connection)
      const attachment = await requestTerminalTicket(
        this.accessToken(), this.loginSession, this.conversation, this.original, this.settled ? undefined : this.position, signal,
      )
      signal.throwIfAborted()
      if (this.settled) {
        this.detach()
        return
      }
      if ("snapshot" in attachment) {
        this.applyStoredSnapshot(attachment.snapshot)
        return
      }
      connection.autoAcquire = attachment.auto_acquire || this.hadControl
      connection.fallback = attachment.fallback ?? undefined
      const socket = openTerminalSocket()
      connection.socket = socket
      socket.addEventListener("open", () => this.send(connection, { ticket: attachment.ticket }))
      socket.addEventListener("message", event => this.receive(connection, event.data))
      socket.addEventListener("close", () => this.disconnected(connection))
      socket.addEventListener("error", () => this.disconnected(connection))
      connection.renewal = setInterval(() => {
        if (this.state.writable && Date.now() - connection.acquiredAt >= LEASE_REFRESH_MS)
          this.control(connection, { kind: "acquire", take_over: false })
      }, LEASE_REFRESH_MS)
    } catch (error) {
      if (this.connection !== connection) return
      if (inaccessible(error)) this.markUnavailable()
      else this.disconnected(connection)
    }
  }

  private expectResponse(connection: Connection) {
    clearTimeout(connection.deadline)
    connection.deadline = setTimeout(() => this.disconnected(connection), RESPONSE_TIMEOUT_MS)
  }

  private send(connection: Connection, frame: object) {
    if (this.connection !== connection) return false
    if (!getSessionAccessToken(this.loginSession)) {
      this.markUnavailable()
      return false
    }
    const socket = connection.socket
    if (!socket || socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 128 * 1024) {
      this.disconnected(connection)
      return false
    }
    socket.send(JSON.stringify(frame))
    return true
  }

  private receive(connection: Connection, data: unknown) {
    if (this.connection !== connection) return
    if (!getSessionAccessToken(this.loginSession)) {
      this.markUnavailable()
      return
    }
    try {
      const frame = parseTerminalFrame(data)
      if (frame.type === "error") {
        if (frame.reason === "unavailable" && connection.fallback) this.applyStoredSnapshot(connection.fallback)
        else if (frame.reason === "access_revoked" || (frame.reason === "unavailable" && !this.settled)) this.markUnavailable()
        else if (frame.reason === "reauthenticate" && !this.reauthenticating) {
          this.reauthenticating = true
          this.disconnected(connection)
          this.update({ phase: "connecting" })
          this.refresh()
        }
        else this.disconnected(connection)
      } else if (frame.type === "ack") {
        this.applyAck(connection, frame)
      } else {
        this.applyOutput(connection, frame)
      }
    } catch {
      this.disconnected(connection)
    }
  }

  private applyStoredSnapshot(snapshot: TerminalSnapshot) {
    const info = terminalInfo(snapshot.state)
    const bytes = encoder.encode(snapshot.text)
    const position = snapshot.position
    const start = position ? position.cursor - bytes.byteLength : undefined
    let frame: Frame | undefined
    let partial = start !== undefined && start > 0
    if (!this.position) {
      frame = { type: "snapshot", screen: snapshot.text, info }
    } else if (position && start !== undefined && start >= 0 &&
      this.position.generation <= position.generation) {
      const offset = this.position.cursor - start
      try {
        const data = offset < 0 ? "\r\n\r\n" + snapshot.text : decoder.decode(bytes.subarray(offset))
        if (data) frame = { type: "output", data }
        partial = offset < 0
      } catch {
        partial = true
      }
    } else partial = true
    this.settled = true
    this.detach()
    this.update({
      phase: "closed", info, stopping: false, writable: false,
      ...(frame && { render: { revision: ++this.revision, frame } }),
      error: partial ? i18n.t("terminalView.partialHistory") : this.state.error,
    })
  }

  private project(data: TerminalObservation, render?: TerminalState["render"]) {
    const info = terminalInfo(data)
    const previous = this.state.info
    const running = info.state === "running"
    const writable = running && data.writable && !this.state.stopping
    this.tty = data.tty
    this.hadControl ||= writable
    if (!writable) this.clearQueue()
    const stopping = running && this.state.stopping
    if (render || this.state.phase !== "connected" || this.state.writable !== writable ||
      this.state.stopping !== stopping || !previous || previous.state !== info.state ||
      previous.exitCode !== info.exitCode || previous.endReason !== info.endReason ||
      previous.cols !== info.cols || previous.rows !== info.rows) {
      this.update({ phase: "connected", info, writable, stopping, ...(render && { render }) })
    }
  }

  private applyOutput(connection: Connection, frame: TerminalOutput) {
    if (this.pendingRender || frame.sequence !== connection.outputSequence + 1 ||
      (frame.complete && frame.state.status === "running")) throw Error("Invalid terminal output order")
    if (!frame.reset && (!this.position || this.position.generation > frame.position.generation ||
      this.position.cursor > frame.position.cursor)) throw Error("Invalid terminal cursor")
    connection.outputSequence = frame.sequence
    this.reauthenticating = false
    if (!connection.control) clearTimeout(connection.deadline)
    const done = () => {
      this.position = frame.position
      if (frame.complete) {
        this.settled = true
        this.update({ phase: "closed", writable: false, stopping: false })
      }
      if (this.connection !== connection) {
        if (this.state.phase !== "disconnected") this.refresh()
        return
      }
      if (!this.send(connection, { type: "consumed", sequence: frame.sequence })) return
      if (frame.complete) {
        this.detach()
      } else if (connection.autoAcquire && frame.state.control_available && frame.state.tty) {
        this.control(connection, { kind: "acquire", take_over: false })
      }
    }
    if (!frame.text && !frame.reset) {
      this.project(frame.state)
      done()
      return
    }
    const revision = ++this.revision
    this.pendingRender = { revision, done }
    this.project(frame.state, {
      revision,
      frame: frame.reset
        ? { type: "snapshot", screen: frame.text, info: terminalInfo(frame.state) }
        : { type: "output", data: frame.text },
    })
  }

  acknowledge = (revision: number) => {
    const pending = this.pendingRender
    if (pending?.revision !== revision) return
    this.pendingRender = undefined
    pending.done()
  }

  private applyAck(connection: Connection, frame: { sequence: number; accepted: boolean; state: TerminalObservation }) {
    const action = connection.control
    if (!action || frame.sequence !== connection.controlSequence) throw Error("Invalid terminal acknowledgement")
    connection.control = undefined
    clearTimeout(connection.deadline)
    this.project(frame.state)
    if (frame.accepted) {
      connection.acquiredAt = Date.now()
      if (action.kind === "acquire") connection.autoAcquire = false
      if (action.kind === "acquire" && this.state.error && this.state.error !== i18n.t("terminalView.inputUnconfirmed")) {
        this.update({ error: undefined })
      }
    } else if (frame.state.status === "running" && !(action.kind === "acquire" && !action.take_over)) {
      this.clearQueue()
      this.update({ error: i18n.t(action.kind === "input" ? "terminalView.inputUnconfirmed" : "terminalView.controlUnavailable") })
    }
    this.flush(connection)
  }

  private control(connection: Connection, action: TerminalControlAction) {
    if (connection !== this.connection || connection.control || !this.visible ||
      this.state.phase !== "connected" || this.state.info?.state !== "running" || this.state.stopping ||
      (action.kind !== "acquire" && !this.state.writable)) return
    connection.control = action
    if (this.send(connection, { type: "control", sequence: ++connection.controlSequence, action }))
      this.expectResponse(connection)
  }

  connect = () => {
    if (!this.visible) return
    if (this.state.phase === "disconnected") this.refresh()
    else if (this.connection && !this.state.writable) {
      this.connection.takeOver = true
      this.flush(this.connection)
    }
  }

  private flush(connection: Connection) {
    if (connection !== this.connection || connection.control) return
    if (connection.takeOver) {
      connection.takeOver = false
      if (!this.state.writable) {
        this.control(connection, { kind: "acquire", take_over: true })
        return
      }
    }
    if (!this.state.writable) return
    if (this.pendingInput) {
      const chars = this.pendingInput
      this.pendingInput = ""
      this.control(connection, { kind: "input", chars })
    } else if (this.wantedSize) {
      const size = this.wantedSize
      this.wantedSize = undefined
      if (size.cols !== this.state.info?.cols || size.rows !== this.state.info?.rows)
        this.control(connection, { kind: "resize", ...size })
    }
  }

  write = (data: string, gesture: boolean) => {
    if (!gesture || !data || !this.visible || !this.state.writable || !this.connection) return
    if (encoder.encode(this.pendingInput + data).byteLength > LIMIT_BYTES) {
      this.update({ error: i18n.t("sessionPanel.inputLimit") })
      return
    }
    this.pendingInput += data
    this.flush(this.connection)
  }

  resize = (cols: number, rows: number) => {
    if (!this.visible || !this.tty || !this.state.writable || !this.connection) return
    this.wantedSize = { cols, rows }
    this.flush(this.connection)
  }

  stop = async () => {
    const signal = this.lifetime?.signal
    if (!this.visible || !signal || signal.aborted || this.state.phase !== "connected" ||
      this.state.info?.state !== "running" || this.state.stopping) return
    this.clearQueue()
    this.update({ stopping: true, writable: false, error: undefined })
    try {
      const response = await createSandboxFileExecutionRequest(
        this.accessToken(), null, { environment_id: this.env, operation: { operation: "terminal_stop", session_id: this.original } }, signal,
      )
      signal.throwIfAborted()
      if (response.environment_id !== this.env || !isWorkspaceResourceId(response.execution_session_id))
        throw new MissingTerminal()
      await this.receipt(response.execution_session_id, signal)
      // The stream retains the terminal's final output and reports the actual exit.
      if (this.state.phase === "connected" && this.state.stopping && this.connection)
        this.expectResponse(this.connection)
    } catch (error) {
      if (signal.aborted) return
      if (inaccessible(error)) this.markUnavailable()
      else this.update({ stopping: false, error: i18n.t("terminalView.stopUnconfirmed") })
    }
  }
}
