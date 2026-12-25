import { createContext, useContext } from "react"
import { useTranslation } from "react-i18next"
import { documentTarget, targetOf } from "@/app/dsh/resource-address"
import { DockActions } from "@/app/dsh/resource-actions"
import { confirm } from "@/lib/app/confirm"
import { notify } from "@/lib/app/notifications"
import { useActionScope } from "@/lib/app/use-action-scope"
import { parseReferenceUri } from "@/lib/workspace-file-reference"

export const AnswerFileSource = createContext<{ id: string; sandboxEnvironmentId?: string | null; label?: string } | null>(null)

// Classify links before the browser resolves relative hrefs against /chat/.
// An address in generated text is a proposal, never proof of file provenance.
export function isAnswerFileLink(href: string) {
  if (/^(workspace|dsh-resource):/i.test(href)) return true
  if (/^(?:[a-z][\w+.-]*:|\/\/|[?#])/i.test(href) || href.includes("?")) return false
  return /\.(?:py|rs|ts|tsx|js|jsx|mjs|json|md|txt|log|csv|tsv|toml|ya?ml|sql|diff|patch|sh|go|java|cpp|c|h|css|xml)(?:#L\d+(?:-L?\d+)?)?$/i.test(href)
}

function machinePath(href: string, environment: string) {
  try {
    const target = targetOf(href)
    const path = target.kind === "machine" && !target.directory && target.environment === environment
      ? target.path
      : /^(workspace|dsh-resource):/i.test(href) ? null : decodeURIComponent(href.split("#")[0])
    if (!path || path.length > 4096 || path.trim() !== path || path.includes("//") ||
        /[\\:?#\p{Cc}\p{Cf}]/u.test(path) || path.split("/").includes("..")) return null
    return path
  } catch {
    return null
  }
}

export function useAnswerFileLink() {
  const source = useContext(AnswerFileSource)
  const dock = useContext(DockActions)
  const capture = useActionScope(JSON.stringify([source?.id, source?.sandboxEnvironmentId]))
  const { t } = useTranslation()
  return async (link: HTMLElement, href: string) => {
    const unavailable = () => notify.warning({ title: t("fileReferences.unavailable") })
    if (!dock || !isAnswerFileLink(href)) return unavailable()
    const pinned = parseReferenceUri(href)
    if (pinned) return dock.openResource(documentTarget(pinned)) || unavailable()
    const environment = source?.sandboxEnvironmentId
    if (!environment) return notify.warning({ title: t("fileReferences.missingSource") })
    const path = machinePath(href, environment)
    if (!path) return notify.warning({ title: t("fileReferences.unsafePath") })
    const owns = capture()
    const route = window.location.pathname
    const machine = source.label && source.label !== environment ? source.label + " (" + environment + ")" : environment
    const allowed = await confirm({
      title: t("fileReferences.confirmRead"),
      description: t(path.startsWith("/") ? "fileReferences.readAbsolute" : "fileReferences.readRelative", { path, environment: machine }),
      confirmLabel: t("fileReferences.openFile"),
      returnFocusTo: link,
    })
    if (!allowed || !owns() || window.location.pathname !== route || !link.isConnected || link.dataset.answerFile !== href) return
    if (!dock.openResource({ kind: "machine", environment, path, directory: false })) unavailable()
  }
}
