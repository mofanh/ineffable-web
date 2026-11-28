import type { ComponentType } from "react"

export const PathLabel: ComponentType<{ path: string; className?: string }>
export const ShortcutKeys: ComponentType<{ keys: readonly string[] }>
export const CompassGlyph: ComponentType<{ size?: number; className?: string }>
export const GuideArtworkFiles: ComponentType<{ size?: number }>
export const PluginArtworkTerminal: ComponentType<{ size?: number }>
export const GuideMoreIcon: ComponentType

type IconProps = { size?: number; className?: string; "aria-hidden"?: "true" }
export const FileTypeIcon: ComponentType<IconProps & ({ path: string } | { kind: "folder" })>
export const IconFolderCloseRegular: ComponentType<IconProps>
export const IconFolderOpenRegular: ComponentType<IconProps>
