import type { SandboxEnvironmentView, SandboxProviderStatusView, SandboxWorkspaceEnvironmentListResponse } from "@/lib/api/api-client"
import { i18n } from "@/lib/i18n/i18n"

export type SandboxAvailability = "ready" | "offline" | "unavailable"

// Only an explicitly offline machine in the authorized directory can be
// preferred while disconnected. Unknown, revoked and partial rows fail closed.
function availability(environment: SandboxEnvironmentView, provider?: SandboxProviderStatusView): SandboxAvailability {
  if (!provider || !["online", "busy", "offline"].includes(provider.status) ||
    !["ready", "bound", "busy", "offline"].includes(environment.status)) return "unavailable"
  return provider.status === "offline" || environment.status === "offline" ? "offline" : "ready"
}

export function sandboxEnvironmentChoices(catalog: SandboxWorkspaceEnvironmentListResponse | null) {
  if (!catalog) return []
  const providers = new Map(catalog.providers.map(provider => [provider.provider_id, provider]))
  return catalog.environments.map(environment => {
    const provider = providers.get(environment.provider_id)
    const state = availability(environment, provider)
    return {
      environmentId: environment.environment_id,
      providerId: environment.provider_id,
      label: provider?.display_name || environment.environment_type || i18n.t("sandboxMachine.title"),
      availability: state,
      status: state === "ready" ? environment.status : state,
    }
  })
}
