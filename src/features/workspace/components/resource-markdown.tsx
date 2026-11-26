import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { documentClass, MarkdownDelegateProvider, parseDocument, renderDocument } from "@/app/dsh/markdown-renderer.js"
import { useAuthSession } from "@/features/auth/app-session"
import { getImageReference, loadImageBlob } from "@/lib/api/images"
import { fileTarget } from "@/app/dsh/resource-address"
import { isWorkspaceResourceId, parseReferenceUri, workspaceDocumentPage } from "@/lib/workspace-file-reference"
import { normalizeAppError } from "@/lib/app/api-errors"
import { statWorkspaceObject, statWorkspacePath, type WorkspaceObject } from "../api/workspace-api"

import { confirmWorkspaceAccess, confirmWorkspaceRestriction, deniedWorkspaceRead } from "../api/workspace-access-recheck"
import { useDocumentBook } from "../model/document-editors"

type ImageTarget = { objectId: string; version?: string }
type ImageIdentity = ImageTarget & { version: string }

class MissingWorkspacePath extends Error {}

const pixel = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=#"
function sourcePath(base: string, value: string) {
  if (/^[a-z][\w+.-]*:|^[\\/]{2}/i.test(value)) return
  const segments = value.startsWith("/") ? [] : base.split("/").slice(0, -1)
  let decoded: string
  try { decoded = decodeURIComponent(value) } catch { return }
  if (decoded.includes("\\") || Array.from(decoded).some(ch => ch.charCodeAt(0) < 32)) return
  for (const part of decoded.split("/")) {
    if (!part || part === ".") continue
    if (part === "..") { if (!segments.length) return; segments.pop() }
    else segments.push(part)
  }
  return segments.join("/")
}
async function describe(token: string, object: Pick<WorkspaceObject, "workspace_id" | "path">, value: string, signal: AbortSignal, identify?: (target: ImageTarget) => void) {
  const [destination] = value.split("#")
  const pinned = parseReferenceUri(destination)
  const queryIndex = destination.indexOf("?")
  const pathname = queryIndex < 0 ? destination : destination.slice(0, queryIndex)
  const query = new URLSearchParams(queryIndex < 0 ? "" : destination.slice(queryIndex+1))
  const explicit = pathname.startsWith("/") ? fileTarget(pathname, query.toString()) : null
  if (explicit?.kind === "invalid") return
  const direct = pinned || (explicit?.kind === "document" ? {workspaceId:explicit.workspace, objectId:explicit.object, versionId:explicit.version} : null)
  if (direct) {
    if (direct.workspaceId === object.workspace_id) identify?.({ objectId: direct.objectId, version: direct.versionId })
    const found = await statWorkspaceObject(token, direct.objectId, { workspaceId: direct.workspaceId, versionId: direct.versionId, signal })
    if (found.object.workspace_id === direct.workspaceId && found.object.id === direct.objectId && (!direct.versionId || found.version?.id === direct.versionId))
      return { object: found.object, version: direct.versionId || found.object.current_version_id, pinned: !!direct.versionId }
    return
  }
  const path = sourcePath(object.path, pathname)
  if (!path) return
  const versions = query.getAll("version")
  if (versions.length > 1 || (versions.length === 1 && !isWorkspaceResourceId(versions[0]))) return
  const found = await statWorkspacePath(token, object.workspace_id, path, signal)
  const entry = found.object
  if (!entry) throw new MissingWorkspacePath()
  if (entry.workspace_id !== object.workspace_id || entry.path !== path) return
  if (versions.length) {
    identify?.({ objectId: entry.id, version: versions[0] })
    const exact = await statWorkspaceObject(token, entry.id, { workspaceId: object.workspace_id, versionId: versions[0], signal })
    if (exact.object.id !== entry.id || exact.object.workspace_id !== entry.workspace_id || exact.version?.id !== versions[0]) return
    return { object: entry, version: versions[0], pinned: true }
  }
  return { object: entry, version: entry.current_version_id, pinned: false }
}

export function ResourceMarkdown({ object, content }: { object: WorkspaceObject; content: string }) {
  const { accessToken } = useAuthSession()
  const book = useDocumentBook()
  const origin = useMemo(() => ({ workspace_id: object.workspace_id, path: object.path }), [object.workspace_id, object.path])
  const { t } = useTranslation()
  const navigate = useNavigate()
  const article = useRef<HTMLElement>(null)
  const lifetime = useRef<AbortController | null>(null)
  const [error, setError] = useState("")
  const parsed = useMemo(() => parseDocument(content, object.workspace_id), [content, object.workspace_id])
  const blocks = useMemo(() => renderDocument(parsed, {
    code: { copyLabel: t("common.copy"), copiedLabel: t("fileReferences.copied"), toolbarLabels: { codeLabel: t("workbench.code"), wrapLabel: t("workbench.wrap"), unwrapLabel: t("workbench.unwrap") } },
    footnotes: t("workbench.footnotes"),
  }, path => parsed.links.has(path) ? pixel + path.slice(2) : undefined), [parsed, t])
  const jump = useCallback((hash: string) => {
    let id: string
    try { id = decodeURIComponent(hash.replace(/^#/, "")) } catch { return }
    const node = [...(article.current?.querySelectorAll<HTMLElement>("[data-anchor]") ?? [])].find(el => el.dataset.anchor === id)
    node?.scrollIntoView({ block: "start" })
  }, [])
  useLayoutEffect(() => {
    const used = new Map<string, number>()
    for (const heading of article.current?.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6") ?? []) {
      const name = (heading.textContent ?? "").trim().toLowerCase().replace(/[^\p{L}\p{N}_\s-]/gu, "").replace(/\s+/g, "-")
      const count = used.get(name) ?? 0
      heading.dataset.anchor = count ? name + "-" + count : name
      used.set(name, count + 1)
    }
    if (window.location.hash) jump(window.location.hash)
  }, [blocks, jump])
  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    if (!accessToken || !article.current) return () => controller.abort()
    const nodes = new Map<HTMLImageElement, string>()
    for (const img of article.current.querySelectorAll<HTMLImageElement>("img")) {
      const src = img.getAttribute("src")
      if (src?.startsWith(pixel)) {
        const value = parsed.links.get("./" + src.slice(pixel.length))
        if (value) { img.dataset.resourceImageKey = value; nodes.set(img, value) }
      } else if (img.dataset.resourceImageKey) nodes.set(img, img.dataset.resourceImageKey)
    }
    const visible = new Set<HTMLImageElement>()
    const urls = new Map<string, ImageIdentity & { url: string }>()
    const queue = new Set<string>()
    type ImageRequest = { controller: AbortController; target?: ImageTarget }
    const inFlight = new Map<string, ImageRequest>()
    const update = (value: string, next?: ImageIdentity & { url: string }) => {
      for (const [img, source] of nodes) if (source === value) {
        if (next) img.src = next.url
        else img.removeAttribute("src")
      }
      const old = urls.get(value)
      if (old) URL.revokeObjectURL(old.url)
      if (next) urls.set(value, next)
      else urls.delete(value)
    }
    const unsubscribePath = book.onMissingPath((workspace, path) => {
      const observed: ImageTarget[] = []
      if (workspace !== origin.workspace_id) return observed
      for (const value of new Set(nodes.values())) {
        if (sourcePath(origin.path, value.split(/[?#]/, 1)[0]) !== path) continue
        const request = inFlight.get(value)
        const displayed = urls.get(value)
        if (displayed) observed.push(displayed)
        if (request?.target) observed.push(request.target)
        request?.controller.abort()
        queue.delete(value)
        update(value)
      }
      return observed
    })
    const unsubscribe = book.onRestriction((workspace, id, version) => {
      if (workspace !== origin.workspace_id) return
      const matches = (target?: ImageTarget) =>
        !target || ((!id || target.objectId === id) && (!version || !target.version || target.version === version))
      for (const [value, request] of inFlight) if (matches(request.target)) {
        request.controller.abort()
        queue.delete(value)
      }
      for (const value of queue) if (matches(urls.get(value))) queue.delete(value)
      for (const [value, loaded] of urls) if (matches(loaded)) update(value)
    })
    const pump = () => {
      for (const value of queue) {
        if (controller.signal.aborted || inFlight.size >= 4) break
        if (inFlight.has(value)) continue
        const request: ImageRequest = { controller: new AbortController() }
        const signal = request.controller.signal
        queue.delete(value)
        inFlight.set(value, request)
        void (async () => {
          const found = await describe(accessToken, origin, value, signal, target => { request.target = target })
          if (!found?.version || found.object.workspace_id !== origin.workspace_id || found.object.kind !== "file") throw Error("unavailable")
          if (signal.aborted) return
          const target = { objectId: found.object.id, version: found.version }
          request.target = target
          const image = await getImageReference(accessToken, { workspace_id: found.object.workspace_id, object_id: found.object.id, version_id: found.version }, signal)
          if (signal.aborted || urls.get(value)?.version === found.version) return
          const bytes = await loadImageBlob(accessToken, image, signal, true)
          if (!signal.aborted) update(value, { ...target, url: URL.createObjectURL(bytes) })
        })().catch(async cause => {
          if (signal.aborted) return
          const target = request.target
          if (!deniedWorkspaceRead(cause) && !(cause instanceof MissingWorkspacePath)) { update(value); return }
          if (target) {
            update(value)
            await confirmWorkspaceRestriction(book, accessToken, origin.workspace_id, target.objectId, target.version, normalizeAppError(cause).status!, controller.signal)
            return
          }
          // A missing path invalidates in-flight opens at that path. Its former object
          // may have moved and can still be opened by stable object/version identity.
          const path = sourcePath(origin.path, value.split(/[?#]/, 1)[0])
          if (!path) { update(value); return }
          const affected = book.invalidatePath(origin.workspace_id, path)
          await confirmWorkspaceAccess(book, accessToken, origin.workspace_id, controller.signal)
          const checked = new Set<string>()
          for (const previous of affected) {
            const key = JSON.stringify([previous.objectId, previous.version])
            if (controller.signal.aborted || checked.has(key)) continue
            checked.add(key)
            try { await statWorkspaceObject(accessToken, previous.objectId, { workspaceId: origin.workspace_id, versionId: previous.version, signal: controller.signal }) }
            catch (verification) {
              if (!controller.signal.aborted && deniedWorkspaceRead(verification)) await confirmWorkspaceRestriction(
                book, accessToken, origin.workspace_id, previous.objectId, previous.version, normalizeAppError(verification).status!, controller.signal,
              )
            }
          }
        }).finally(() => {
          inFlight.delete(value)
          pump()
        })
      }
    }
    let nextImage = 0
    const refresh = () => {
      const wanted = new Set(document.visibilityState === "visible" ? [...visible].map(img => nodes.get(img)!) : [])
      for (const value of queue) if (!wanted.has(value)) queue.delete(value)
      for (const [value, request] of inFlight) if (!wanted.has(value)) request.controller.abort()
      for (const value of urls.keys()) if (!wanted.has(value)) update(value)
      const values = [...wanted]
      for (let index = 0; index < Math.min(16, values.length); index++) {
        const value = values[(nextImage + index) % values.length]
        const current = inFlight.get(value)
        if (!current || current.controller.signal.aborted) queue.add(value)
      }
      nextImage = values.length ? (nextImage + 16) % values.length : 0
      pump()
    }
    const observer = new IntersectionObserver(entries => {
      for (const e of entries) { if (e.isIntersecting) visible.add(e.target as HTMLImageElement); else visible.delete(e.target as HTMLImageElement) }
      refresh()
    })
    for (const img of nodes.keys()) observer.observe(img)
    const interval = window.setInterval(refresh, 60_000)
    window.addEventListener("online", refresh); window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      unsubscribe(); unsubscribePath(); controller.abort(); observer.disconnect(); clearInterval(interval)
      window.removeEventListener("online", refresh); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh)
      for (const img of nodes.keys()) img.removeAttribute("src")
      for (const request of inFlight.values()) request.controller.abort()
      queue.clear()
      for (const { url } of urls.values()) URL.revokeObjectURL(url)
    }
  }, [parsed, accessToken, origin, book])
  const open = async (key: string) => {
    const value = parsed.links.get(key) ?? parsed.links.get("./" + key)
    const signal = lifetime.current?.signal
    if (!value || !accessToken || !signal || signal.aborted) return
    if (value.startsWith("#")) { jump(value); return }
    try {
      const found = await describe(accessToken, origin, value, signal)
      if (signal.aborted) return
      if (!found) { setError(t("fileReferences.unavailable")); return }
      setError("")
      const hash = value.includes("#") ? "#" + value.split("#").slice(1).join("#") : ""
      void navigate(found.object.kind === "folder"
        ? "/workspace/" + found.object.workspace_id + "/objects?" + new URLSearchParams({ path: found.object.path })
        : workspaceDocumentPage({ workspaceId: found.object.workspace_id, objectId: found.object.id, versionId: found.pinned ? found.version : undefined }) + hash)
    } catch (cause) { if (!signal.aborted) setError(normalizeAppError(cause).message) }
  }
  return <article ref={article} data-document-markdown className={documentClass + " min-w-0 px-4 py-4 text-sm leading-6 [overflow-wrap:anywhere] [&_h1]:text-[1.5em] [&_pre]:overflow-x-auto [&_table]:block [&_table]:overflow-x-auto"}>
    {error && <p role="alert">{error}</p>}<MarkdownDelegateProvider openFile={open}>{blocks}</MarkdownDelegateProvider>
  </article>
}
