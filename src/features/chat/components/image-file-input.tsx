import type { Ref } from "react"
import { useTranslation } from "react-i18next"

export function ImageFileInput({ ref, onFiles }: {
  ref?: Ref<HTMLInputElement>
  onFiles?: (files: File[]) => void
}) {
  const { t } = useTranslation()
  return <input
    ref={ref}
    type="file"
    accept="image/png,image/jpeg,image/webp"
    multiple
    className="hidden"
    aria-label={t("images.add")}
    onChange={event => {
      const files = Array.from(event.target.files ?? [])
      event.target.value = ""
      if (files.length) onFiles?.(files)
    }}
  />
}
