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
      status: state === "ready" && ["bound", "busy"].includes(environment.status) ? environment.status : state,
    }
  })
}
