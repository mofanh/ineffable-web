import type { ComponentType } from "react"

export const PathLabel: ComponentType<{ path: string; className?: string }>
export const ShortcutKeys: ComponentType<{ keys: readonly string[] }>
export const CompassGlyph: ComponentType<{ size?: number; className?: string }>
export const GuideArtworkFiles: ComponentType<{ size?: number }>
export const PluginArtworkTerminal: ComponentType<{ size?: number }>
export const GuideMoreIcon: ComponentType
