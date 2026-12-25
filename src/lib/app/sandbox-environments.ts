import type { SandboxAvailability, SandboxEnvironmentView, SandboxProviderStatusView, SandboxWorkspaceEnvironmentListResponse } from "@/lib/api/api-client"
import { i18n } from "@/lib/i18n/i18n"

// A visible team machine does not imply permission to execute. Only older
// directory responses without the projection use the transport status.
function availability(
  projection: SandboxWorkspaceEnvironmentListResponse["execution_availability"],
  environment: SandboxEnvironmentView,
  provider?: SandboxProviderStatusView,
): SandboxAvailability {
  if (projection !== undefined) {
    const state = projection?.[environment.environment_id]
    return state === "ready" || state === "offline" ? state : "unavailable"
  }
  if (!provider || !["online", "busy", "offline"].includes(provider.status) ||
    !["ready", "bound", "busy", "offline"].includes(environment.status)) return "unavailable"
  return provider.status === "offline" || environment.status === "offline" ? "offline" : "ready"
}

const INACTIVE_LOCAL_MACHINE_MS = 30 * 24 * 60 * 60 * 1000

// Only a display hint. Keep the full catalog for bindings, history and refresh.
function inactiveLocalMachine(provider: SandboxProviderStatusView | undefined, state: SandboxAvailability) {
  if (state !== "offline" || provider?.provider_type !== "local_daemon" ||
    provider.display_name !== "local-daemon" || typeof provider.last_seen_at !== "string") return
  const lastSeen = Date.parse(provider.last_seen_at)
  if (!Number.isFinite(lastSeen) || Date.now() - lastSeen < INACTIVE_LOCAL_MACHINE_MS) return
  return new Date(lastSeen).toLocaleString(i18n.language, { dateStyle: "short", timeStyle: "short" })
}

export function sandboxEnvironmentChoices(catalog: SandboxWorkspaceEnvironmentListResponse | null) {
  if (!catalog) return []
  const providers = new Map(catalog.providers.map(provider => [provider.provider_id, provider]))
  return catalog.environments.map(environment => {
    const provider = providers.get(environment.provider_id)
    const state = availability(catalog.execution_availability, environment, provider)
    return {
      environment,
      environmentId: environment.environment_id,
      providerId: environment.provider_id,
      label: provider?.display_name || environment.environment_type || i18n.t("sandboxMachine.title"),
      availability: state,
      inactiveLastSeen: inactiveLocalMachine(provider, state),
      status: state === "ready" && ["bound", "busy"].includes(environment.status) ? environment.status : state,
    }
  })
}
