import * as React from "react"
import { useTranslation } from "react-i18next"
import { ImageGallery } from "@/components/app/image-gallery"
import { Button } from "@/components/ui/button"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import type { WorkspaceObject } from "@/features/workspace/api/workspace-api"
import { getImageReference, type ImageReference } from "@/lib/api/images"
import { normalizeAppError } from "@/lib/app/api-errors"
import { notify } from "@/lib/app/notifications"
import { prepareImageReferenceTarget, requestImageReference } from "@/lib/image-reference-events"

export function WorkspaceImagePreview({ object, versionId = object.current_version_id, onReadError }: { object: WorkspaceObject; versionId?: string | null; onReadError: (cause: unknown, versionId: string) => void }) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const { getConversationSelectionIdentity } = useConversationSession()
  const pendingReference = React.useRef<AbortController | null>(null)
  const [isPreparingReference, setIsPreparingReference] = React.useState(false)
  React.useEffect(() => {
    setIsPreparingReference(false)
    return () => {
      pendingReference.current?.abort()
      pendingReference.current = null
    }
  }, [currentSessionId, object.id, object.workspace_id, versionId])
  const [image, setImage] = React.useState<ImageReference | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [retry, setRetry] = React.useState(0)
  const reportReadError = React.useCallback((cause: unknown) => {
    if (versionId) onReadError(cause, versionId)
  }, [onReadError, versionId])
  React.useEffect(() => {
    setImage(null)
    setError(null)
    if (!accessToken || !versionId) return
    const controller = new AbortController()
    void getImageReference(accessToken, versionId, controller.signal).then(reference => {
      if (controller.signal.aborted) return
      if (reference.version_id !== versionId || reference.object_id !== object.id || reference.workspace_id !== object.workspace_id) {
        setError(t("images.loadFailed")); return
      }
      setImage(reference)
    }).catch(cause => {
      if (controller.signal.aborted) return
      reportReadError(cause)
      setError(normalizeAppError(cause, { fallbackMessage: t("images.loadFailed") }).message)
    })
    return () => controller.abort()
  }, [accessToken, versionId, object.id, object.workspace_id, reportReadError, retry, t])
  const addReference = async (reference: ImageReference) => {
    if (pendingReference.current) return
    const owner = getConversationSelectionIdentity()
    if (!currentSessionId || owner.sessionId !== currentSessionId) return
    const controller = new AbortController()
    pendingReference.current = controller
    setIsPreparingReference(true)
    try {
      const ready = await prepareImageReferenceTarget(controller.signal)
      const current = getConversationSelectionIdentity()
      if (controller.signal.aborted || current.sessionId !== owner.sessionId || current.version !== owner.version) return
      if (!ready || !requestImageReference({ sessionId: currentSessionId, version: owner.version }, reference)) {
        notify.info({ title: t("images.referenceUnavailable") })
      }
    } finally {
      if (pendingReference.current === controller) {
        pendingReference.current = null
        setIsPreparingReference(false)
      }
    }
  }
  return <div className="mx-auto flex min-h-72 max-w-4xl flex-col items-center justify-center gap-3 px-4 py-8">
    {image ? <>
      <ImageGallery images={[image]} accessToken={accessToken} onReference={addReference} onReadError={reportReadError} />
      <span className="text-xs text-muted-foreground">{image.width} × {image.height}</span>
      <Button variant="outline" size="sm" disabled={isPreparingReference} onClick={() => void addReference(image)}>{t("images.useReference")}</Button>
    </> : <div role="status" className="text-sm text-muted-foreground">
      {error || !versionId ? <Button variant="ghost" onClick={() => { setError(null); setRetry(value => value + 1) }}>{error ?? t("images.unavailableRetry")}</Button> : t("common.loading")}
    </div>}
  </div>
}
