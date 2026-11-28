export function sidebarShortcut(id: string): { id: string; aria: string; keys: string[] }
export function matchSidebarShortcut(event: KeyboardEvent, allowed: readonly string[]): string | null
