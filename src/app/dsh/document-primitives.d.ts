import type { ComponentPropsWithoutRef, ComponentType, ForwardRefExoticComponent, RefAttributes } from "react"

export function observeComposition(document: Document): { guards(event: KeyboardEvent): boolean; dispose(): void }
export const QuotePreview: ComponentType<{ text: string; removal?: { label: string; onRemove: () => void } }>
export const PathLabel: ComponentType<{ path: string; className?: string }>
export const ShortcutKeys: ComponentType<{ keys: readonly string[] }>
export const CompassGlyph: ComponentType<{ size?: number; className?: string }>
export const GuideArtworkFiles: ComponentType<{ size?: number }>
export const PluginArtworkTerminal: ComponentType<{ size?: number }>
export const GuideMoreIcon: ComponentType
export const MenuSurface: ForwardRefExoticComponent<ComponentPropsWithoutRef<"div"> & RefAttributes<HTMLDivElement> & {
  compact?: boolean
  phase?: "enter" | "dismiss" | "replace"
}>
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
export type StateDotState = "done" | "warning" | "ongoing" | "error" | "idle"
export const StateDot: ComponentType<{
  state: StateDotState
  size?: number
  className?: string
  appearance?: "dot" | "step"
}>
export const IconApiOutlineRegular: ComponentType<IconProps>
export const IconBranchOutlineRegular: ComponentType<IconProps>
export const IconChecklistOutlineRegular: ComponentType<IconProps>
export const IconChevronDownOutlineRegular: ComponentType<IconProps>
export const IconChevronUpOutlineRegular: ComponentType<IconProps>
export const IconContextInjectionOutlineRegular: ComponentType<IconProps>
export const IconFolderCloseRegular: ComponentType<IconProps>
export const IconFolderOpenRegular: ComponentType<IconProps>
