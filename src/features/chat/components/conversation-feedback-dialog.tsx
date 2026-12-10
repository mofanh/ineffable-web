import { useCallback, useState } from "react"
import { useTranslation } from "react-i18next"
import { AppDialog, DataState } from "@/components/app"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { useAuthSession, useConversationSession } from "@/features/auth/app-session"
import { requestApiJson } from "@/lib/api/base-client"
import { normalizeAppError } from "@/lib/app/api-errors"
import { useApiResource } from "@/lib/app/use-api-resource"
import { notify } from "@/lib/app/notifications"

type Feedback = { helpful: boolean | null; note: string }

export function ConversationFeedbackDialog({ conversation, sequence, vote, onClose }: {
  conversation: string; sequence: number; vote?: boolean; onClose(): void
}) {
  const { t } = useTranslation()
  const { accessToken, currentSessionId } = useAuthSession()
  const { getConversationSelectionIdentity } = useConversationSession()
  const path = "/gateway/v1/conversations/" + encodeURIComponent(conversation) + "/feedback/" + sequence
  const prior = useApiResource({
    enabled: Boolean(accessToken && currentSessionId),
    load: useCallback(() => requestApiJson<Feedback | null>(path, { accessToken, expectedSessionId: currentSessionId ?? undefined }), [accessToken, currentSessionId, path]),
  })
  const [edit, setEdit] = useState<Partial<Feedback>>({ helpful: vote })
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const note = edit.note ?? prior.data?.note ?? ""
  const helpful = edit.helpful === undefined ? prior.data?.helpful ?? null : edit.helpful
  const valid = (helpful !== null || note.trim().length > 0) && new TextEncoder().encode(note.trim()).length <= 4096

  async function save() {
    if (pending || !valid || !currentSessionId) return
    const captured = getConversationSelectionIdentity()
    const current = () => {
      const identity = getConversationSelectionIdentity()
      return identity.sessionId === captured.sessionId && identity.version === captured.version
    }
    setPending(true)
    setError("")
    try {
      await requestApiJson<Feedback>(path, { method: "PUT", accessToken, expectedSessionId: currentSessionId, body: { helpful, note } })
      if (current()) { notify.success({ title: t("conversationFeedback.saved") }); onClose() }
    } catch (cause) {
      if (current()) setError(normalizeAppError(cause).message)
    } finally { if (current()) setPending(false) }
  }

  return <AppDialog open title={t(sequence === 0 ? "conversationFeedback.title" : "conversationFeedback.reply")}
    onOpenChange={open => { if (!open && !pending) onClose() }}>
    <DataState state={prior.state} error={prior.error} onRetry={prior.reload}>
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); void save() }}>
        {sequence > 0 && <div className="flex gap-2">
          <Button size="sm" type="button" variant={helpful === true ? "secondary" : "outline"} aria-pressed={helpful === true} onClick={() => setEdit(value => ({ ...value, helpful: true }))}>{t("conversationFeedback.helpful")}</Button>
          <Button size="sm" type="button" variant={helpful === false ? "secondary" : "outline"} aria-pressed={helpful === false} onClick={() => setEdit(value => ({ ...value, helpful: false }))}>{t("conversationFeedback.unhelpful")}</Button>
        </div>}
        <Textarea aria-label={t("conversationFeedback.note")} value={note} maxLength={4096} onChange={event => setEdit(value => ({ ...value, note: event.target.value }))} />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit" disabled={!valid || pending}>{t("common.save")}</Button>
        </div>
      </form>
    </DataState>
  </AppDialog>
}
