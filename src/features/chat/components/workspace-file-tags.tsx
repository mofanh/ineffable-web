import { XIcon } from "lucide-react"
import { OpenResource } from "@/app/dsh/resource-actions"
import { documentTarget } from "@/app/dsh/resource-address"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { referenceUri, type WorkspaceFileReference } from "@/lib/workspace-file-reference"

export function WorkspaceFileTags({ references, onRemove }: { references: WorkspaceFileReference[]; onRemove?: (uri: string) => void }) {
  const { t } = useTranslation()
  return <div className="flex min-w-0 flex-wrap gap-1.5" data-workspace-file-tags>
    {references.map(ref => {
      const props = { title: ref.label, className: "truncate underline-offset-2 hover:underline" }
      return <span key={referenceUri(ref)} className="inline-flex max-w-full items-center gap-1 rounded-lg border bg-muted/40 px-2 py-1 text-xs">
        <OpenResource {...props} target={documentTarget(ref)}>{ref.label}</OpenResource>
        {onRemove && <Button type="button" variant="ghost" size="icon" className="size-5 shrink-0" aria-label={t("fileReferences.remove", { name: ref.label })} onClick={() => onRemove(referenceUri(ref))}><XIcon className="size-3" /></Button>}
      </span>
    })}
  </div>
}
