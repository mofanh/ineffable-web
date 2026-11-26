import { requestApiJson } from "@/lib/api/base-client"
import { getCurrentAuthSessionId } from "@/lib/api/auth-session-runtime"

export type SandboxPreviewSessionTicket = { launch_url: string; expires_at: string }

export function createSandboxPreviewLauncher() {
  let pending: { key: string; request: Promise<SandboxPreviewSessionTicket> } | null = null
  return (accessToken: string, exposureId: string) => {
    const sessionId = getCurrentAuthSessionId()
    const key = JSON.stringify([sessionId, exposureId])
    if (pending?.key === key) return pending.request
    const request = issuePreviewTicket(accessToken, sessionId, exposureId)
    pending = { key, request }
    const release = () => { if (pending?.request === request) pending = null }
    void request.then(release, release)
    return request
  }
}

async function issuePreviewTicket(accessToken: string, sessionId: string | null | undefined, exposureId: string) {
  const ticket = await requestApiJson<SandboxPreviewSessionTicket>(
    `/gateway/v1/sandbox/exposures/${encodeURIComponent(exposureId)}/session`,
    { method: "POST", accessToken, expectedSessionId: sessionId ?? undefined },
  )
  const url = new URL(ticket.launch_url)
  if (!(url.protocol === "https:" || url.protocol === "http:") || url.username || url.password ||
      url.origin === window.location.origin || url.hostname.split(".")[0] !== exposureId.toLowerCase() ||
      !url.searchParams.get("__ineffable_preview_ticket")) throw new Error("Invalid Sandbox preview ticket")
  return ticket
}
