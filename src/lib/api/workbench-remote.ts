/** Project existing Gateway calls onto the named DSH Host methods in the product profile. */
export function workbenchRemotePath(path: string, method = "GET"): string | undefined {
  const [pathname, query = ""] = path.split("?")
  if (method.toUpperCase() !== (pathname === "/gateway/v1/conversations/send" ? "POST" : "GET")) return
  const prefix = "/workbench/v1/"
  const sessions: Record<string, string> = {
    "/gateway/v1/conversations/send": "prompt",
    "/gateway/v1/conversations/subscribe": "follow",
    "/gateway/v1/conversations/messages": "history",
  }
  if (Object.hasOwn(sessions, pathname)) return prefix + "session/" + sessions[pathname] + (query ? "?" + query : "")
  const params = new URLSearchParams(query)
  const stat = /^\/gateway\/v1\/workspace-objects\/([^/]+)$/.exec(pathname)
  if (stat) {
    params.append("object_id", decodeURIComponent(stat[1]))
    return prefix + "workspace/stat?" + params
  }
  const read = /^\/gateway\/v1\/workspace-object-versions\/([^/]+)\/(content|raw|image|image-preview)$/.exec(pathname)
  if (!read) return
  params.set("version_id", decodeURIComponent(read[1]))
  return prefix + "workspace/" + (read[2] === "image-preview" ? "preview" : read[2]) + "?" + params
}
