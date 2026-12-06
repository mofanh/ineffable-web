import { useContext } from "react"
import { PaperclipIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { useConversationSession } from "@/features/auth/app-session"
import { notify } from "@/lib/app/notifications"
import type { WorkspaceFileReference } from "@/lib/workspace-file-reference"
import { DocumentScope } from "../model/document-editors"

export const ADD_WORKSPACE_REFERENCE = "ineffable:add-workspace-reference"
export type AddFileRequest = ReturnType<ReturnType<typeof useConversationSession>["getConversationSelectionIdentity"]> & { file: WorkspaceFileReference }

export function AddFileToConversation({ file }: { file: WorkspaceFileReference }) {
  const { t } = useTranslation()
  const scope = useContext(DocumentScope)
  const { getConversationSelectionIdentity } = useConversationSession()
  if (!scope) return null
  const label = t("workbench.addReference")
  return <Button size="icon-sm" variant="ghost" aria-label={label} title={label} onClick={() => {
    const request = new CustomEvent<AddFileRequest>(ADD_WORKSPACE_REFERENCE, {
      cancelable: true, detail: { ...getConversationSelectionIdentity(), file },
    })
    if (window.dispatchEvent(request)) notify.info({ title: t("workbench.composerBusy") })
  }}><PaperclipIcon aria-hidden="true" /></Button>
}

