export type MachineWorkspaceFile = { digest: string | null; size: number; text: string | null }

export type MachineWorkspaceObservation = {
  roots: string[]
  changes: { root: number; path: string; before: MachineWorkspaceFile | null; after: MachineWorkspaceFile | null }[]
  truncated: boolean
}
