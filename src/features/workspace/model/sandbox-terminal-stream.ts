import { z } from "zod"
import { requestApiJson, toApiUrl } from "@/lib/api/base-client"

const STREAM = "/gateway/v1/sandbox/terminals/stream"
const MAX_FRAME_CHARS = 128 * 1024
const sequence = z.number().int().min(1).max(0xffffffff)
const position = z.object({ cursor: z.number().int().nonnegative(), generation: z.number().int().nonnegative() })
const terminalState = z.object({
  status: z.enum(["running", "exited", "failed", "timed_out", "interrupted"]),
  exit_code: z.number().int().nullish(),
  cols: z.number().int().min(1).max(1000),
  rows: z.number().int().min(1).max(1000),
  tty: z.boolean(),
  writable: z.boolean(),
  control_available: z.boolean(),
})
const output = z.object({
  type: z.literal("output"), sequence, position, state: terminalState,
  text: z.string(), reset: z.boolean(), complete: z.boolean(),
})
const frame = z.discriminatedUnion("type", [
  output,
  z.object({ type: z.literal("ack"), sequence, state: terminalState, accepted: z.boolean() }),
  z.object({ type: z.literal("error"), reason: z.enum(["unavailable", "access_revoked", "reauthenticate", "disconnected", "protocol"]) }),
])
const snapshot = z.object({ text: z.string(), state: terminalState, position: position.nullish() })
const attachment = z.union([
  z.object({ ticket: z.uuid(), auto_acquire: z.boolean(), fallback: snapshot.nullish() }),
  z.object({ snapshot }),
])

export type TerminalPosition = z.infer<typeof position>
export type TerminalObservation = z.infer<typeof terminalState>
export type TerminalOutput = z.infer<typeof output>
export type TerminalSnapshot = z.infer<typeof snapshot>

export function parseTerminalFrame(data: unknown) {
  if (typeof data !== "string" || data.length > MAX_FRAME_CHARS) throw Error("Invalid terminal frame")
  return frame.parse(JSON.parse(data))
}

export async function requestTerminalTicket(
  accessToken: string, session: string, conversation: string, execution: string,
  cursor: TerminalPosition | undefined, signal: AbortSignal,
) {
  return attachment.parse(await requestApiJson("/gateway/v1/sandbox/terminals/attach", {
    method: "POST", accessToken, expectedSessionId: session, signal,
    body: { conversation_id: conversation, execution_session_id: execution, position: cursor },
  }))
}

export function openTerminalSocket() {
  const url = new URL(toApiUrl(STREAM), window.location.href)
  if (url.protocol === "https:") url.protocol = "wss:"
  else if (url.protocol === "http:") url.protocol = "ws:"
  return new WebSocket(url)
}
