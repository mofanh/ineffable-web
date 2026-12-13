import type { ServiceOperation } from "./api"

const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0

export function decodeServiceResult(kind: ServiceOperation["output"] | undefined, value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return
  const { files, bytes, empty, has_empty } = value as Record<string, unknown>
  const keys = Object.keys(value).length
  if (!count(empty) || empty > 500) return
  if (kind === "FileCounts" && keys === 3 && count(files) && count(bytes) &&
    files <= 500 && empty <= files && bytes >= files - empty && (files !== empty || bytes === 0)) {
    return { kind, files, bytes, empty } as const
  }
  if (kind === "EmptyFileCheck" && keys === 2 && has_empty === (empty > 0)) {
    return { kind, has_empty, empty } as const
  }
}
