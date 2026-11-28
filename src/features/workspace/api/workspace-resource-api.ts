import {
  getWorkspaceObjectContent,
  listWorkspaceDirectory,
  statWorkspaceObject,
  type WorkspaceObjectContentResponse,
} from "@/features/workspace/api/workspace-api"

type InFlightRequest<T> = {
  accessToken: string
  promise: Promise<T>
}

const workspaceContentRequests = new Map<
  string,
  InFlightRequest<WorkspaceObjectContentResponse>
>()

function reuseInFlightRequest<T>({
  requests,
  key,
  accessToken,
  load,
}: {
  requests: Map<string, InFlightRequest<T>>
  key: string
  accessToken: string
  load: () => Promise<T>
}) {
  const active = requests.get(key)
  if (active?.accessToken === accessToken) {
    return active.promise
  }

  const promise = load()
  requests.set(key, { accessToken, promise })
  void promise.then(
    () => {
      if (requests.get(key)?.promise === promise) {
        requests.delete(key)
      }
    },
    () => {
      if (requests.get(key)?.promise === promise) {
        requests.delete(key)
      }
    }
  )
  return promise
}

export function getWorkspaceObjectContentDeduped(
  accessToken: string,
  workspaceId: string,
  objectId: string
) {
  return reuseInFlightRequest({
    requests: workspaceContentRequests,
    key: `${workspaceId}:${objectId}`,
    accessToken,
    load: () => getWorkspaceObjectContent(accessToken, workspaceId, objectId),
  })
}

const directoryRequests = new Map<string, InFlightRequest<Awaited<ReturnType<typeof listWorkspaceDirectory>>>>()
export function listWorkspaceDirectoryDeduped(accessToken: string, workspaceId: string, path = "", cursor?: string) {
  return reuseInFlightRequest({ requests: directoryRequests, key: JSON.stringify([workspaceId, path, cursor]),
    accessToken, load: () => listWorkspaceDirectory(accessToken, workspaceId, path, cursor) })
}

// Metadata chooses the representation before any text decoding request.
export function isWorkspaceImage(mimeType?: string | null) {
  return Boolean(mimeType?.toLowerCase().startsWith("image/"))
}
const metadataRequests = new Map<string, InFlightRequest<Awaited<ReturnType<typeof statWorkspaceObject>>>>()

export function invalidateWorkspaceDocumentMetadata(workspaceId: string, objectId: string) {
  metadataRequests.delete(`${workspaceId}:${objectId}`)
}

export function getWorkspaceDocumentMetadata(accessToken: string, workspaceId: string, objectId: string) {
  return reuseInFlightRequest({ requests: metadataRequests, key: `${workspaceId}:${objectId}`, accessToken,
    load: () => statWorkspaceObject(accessToken, objectId, { workspaceId }) })
}
