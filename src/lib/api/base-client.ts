import { workbenchRemotePath } from "./workbench-remote"
import { ApiRequestError } from "@/lib/app/api-errors"
import {
  captureAuthSession,
  getLatestAccessToken,
  refreshAuthSession,
} from "@/lib/api/auth-session-runtime"

const API_BASE_URL =
  (import.meta.env?.VITE_GATEWAY_API_BASE_URL as string | undefined)?.trim() ||
  (import.meta.env?.VITE_API_BASE_URL as string | undefined)?.trim() ||
  ""

export function getApiBaseUrl() {
  return API_BASE_URL || "(same-origin)"
}

export function toApiUrl(path: string, method = "GET") {
  if (import.meta.env?.VITE_WORKBENCH_TRANSPORT === "host") {
    const remote = workbenchRemotePath(path, method)
    if (remote) return remote
  }
  if (!API_BASE_URL) {
    return path
  }

  const normalizedBase = API_BASE_URL.replace(/\/$/, "")
  const normalizedPath = path.startsWith("/") ? path : `/${path}`

  return `${normalizedBase}${normalizedPath}`
}

export function buildApiHeaders(options?: {
  accessToken?: string | null
  workspaceId?: string | null
  accept?: string
}) {
  const headers: Record<string, string> = {
    Accept: options?.accept ?? "application/json",
  }

  if (options?.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`
  }

  if (options?.workspaceId) {
    headers["x-tenant-id"] = options.workspaceId
  }

  return headers
}

export function createIdempotencyKey(prefix = "web") {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`

  return `${prefix}-${random}`
}

export async function parseApiError(response: Response) {
  const text = await response.text()

  try {
    const parsed = JSON.parse(text) as { error?: string }
    return parsed.error || text || `Request failed: ${response.status}`
  } catch {
    return text || `Request failed: ${response.status}`
  }
}

/** Preserve the same structured server error for JSON and streaming sends. */
export async function parseApiRequestError(response: Response): Promise<ApiRequestError> {
  const detail = await response.clone().json().catch(() => null) as { reason?: unknown } | null
  return new ApiRequestError(await parseApiError(response), {
    status: response.status,
    cause: typeof detail?.reason === "string" ? { reason: detail.reason } : undefined,
  })
}

export function createApiError(message: string, status?: number) {
  return new ApiRequestError(message, { status })
}

export async function requestApi(
  path: string,
  options?: RequestInit & {
    accessToken?: string | null
    workspaceId?: string | null
    expectedSessionId?: string
  }
) {
  const { accessToken, workspaceId, expectedSessionId, headers, ...requestInit } = options ?? {}
  const isCurrentSession = captureAuthSession(accessToken, expectedSessionId)
  const assertSession = () => {
    if (!isCurrentSession()) {
      throw createApiError("Authentication session changed", 409)
    }
  }
  const performRequest = (token: string | null) => {
    assertSession()
    return fetch(toApiUrl(path, requestInit.method), {
      ...requestInit,
      headers: {
        ...buildApiHeaders({
          accessToken: token,
          workspaceId,
          accept:
            typeof headers === "object" && headers
              ? new Headers(headers).get("Accept") ?? undefined
              : undefined,
        }),
        ...(headers ? Object.fromEntries(new Headers(headers).entries()) : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    })
  }

  const initialAccessToken = getLatestAccessToken(accessToken)
  const response = await performRequest(initialAccessToken)
  assertSession()
  if (!accessToken || response.status !== 401) {
    return response
  }

  const refreshedAccessToken = await refreshAuthSession(initialAccessToken, { reportTransientError: true }).finally(assertSession)
  if (!refreshedAccessToken) {
    return response
  }

  const retriedResponse = await performRequest(refreshedAccessToken)
  assertSession()
  // A resource response cannot revoke the session whose refresh just succeeded.
  return retriedResponse
}

export async function requestApiJson<T>(
  path: string,
  options?: {
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
    accessToken?: string | null
    workspaceId?: string | null
    body?: unknown
    expectedSessionId?: string
    idempotencyKey?: string
    signal?: AbortSignal
    cache?: RequestCache
  },
) {
  const isCurrentSession = captureAuthSession(options?.accessToken, options?.expectedSessionId)
  const assertSession = () => {
    if (!isCurrentSession()) throw createApiError("Authentication session changed", 409)
  }
  assertSession()
  const response = await requestApi(path, {
    method: options?.method ?? "GET",
    accessToken: options?.accessToken,
    workspaceId: options?.workspaceId,
    expectedSessionId: options?.expectedSessionId,
    signal: options?.signal,
    cache: options?.cache,
    headers: {
      ...(options?.body ? { "Content-Type": "application/json" } : {}),
      ...(options?.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
    },
    body: options?.body ? JSON.stringify(options.body) : undefined,
  })

  if (!response.ok) {
    const error = await parseApiRequestError(response)
    assertSession()
    throw error
  }

  const body = (await response.json()) as T
  assertSession()
  return body
}
