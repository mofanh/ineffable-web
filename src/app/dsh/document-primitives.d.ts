import type { ComponentType } from "react"

export const PathLabel: ComponentType<{ path: string; className?: string }>
export const ShortcutKeys: ComponentType<{ keys: readonly string[] }>
export const CompassGlyph: ComponentType<{ size?: number; className?: string }>
export const GuideArtworkFiles: ComponentType<{ size?: number }>
export const PluginArtworkTerminal: ComponentType<{ size?: number }>
export const GuideMoreIcon: ComponentType
export function languageForPath(path: string): string | undefined
export const CodeBlock: ComponentType<{
  code: string
  lang?: string
  className?: string
  lineNumbers?: boolean
  copyLabel: string
  copiedLabel: string
  toolbarLabels?: { codeLabel: string; wrapLabel: string; unwrapLabel: string }
}>

type IconProps = { size?: number; className?: string; "aria-hidden"?: "true" }
export const FileTypeIcon: ComponentType<IconProps & ({ path: string } | { kind: "folder" })>
export const IconApiOutlineRegular: ComponentType<IconProps>
export const IconBranchOutlineRegular: ComponentType<IconProps>
export const IconContextInjectionOutlineRegular: ComponentType<IconProps>
export const IconFolderCloseRegular: ComponentType<IconProps>
export const IconFolderOpenRegular: ComponentType<IconProps>
