import type { Manifest, ServiceOperation } from "./api"

type Field = { type: "integer"; minimum: number; maximum: number } |
  { type: "string"; maxLength: number } | { type: "boolean" }
export type Schema = {
  type: "object"
  required: string[]
  additionalProperties: false
  properties: Record<string, Field>
}
export type TypedOperation = Pick<ServiceOperation, "title" | "description" | "handler" | "surfaces"> & {
  input: Schema
  output: Schema
  document?: "read" | "write"
}
export type Values = Record<string, string | boolean | number>

function validSchema(schema: Schema) {
  if (!schema || schema.type !== "object" || schema.additionalProperties !== false ||
    !Array.isArray(schema.required) || !schema.properties || Array.isArray(schema.properties) ||
    schema.required.length < 1 || schema.required.length > 16 || new Set(schema.required).size !== schema.required.length ||
    Object.keys(schema.properties).length !== schema.required.length) return false
  return schema.required.every(key => {
    if (typeof key !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(key) || ["constructor", "prototype"].includes(key) ||
      !Object.hasOwn(schema.properties, key)) return false
    const field = schema.properties[key]
    if (field?.type === "integer") return Number.isSafeInteger(field.minimum) && Number.isSafeInteger(field.maximum) && field.minimum <= field.maximum
    if (field?.type === "string") return Number.isInteger(field.maxLength) && field.maxLength >= 1 && field.maxLength <= 1024
    return field?.type === "boolean"
  })
}

// Read the negotiated projection, never the unverified manifest in an upload.
export function supports(manifest: Manifest) {
  if (!manifest || ![1, 2, 3].includes(manifest.api_version)) return false
  if (![manifest.actions, manifest.slots, manifest.permissions, manifest.dependencies].every(Array.isArray)) return false
  if (manifest.api_version !== 3) return true
  const ops = Object.values(manifest.operations ?? {})
  return manifest.runtime === "isolated-js@1" && ops.length > 0 && ops.length <= 8 && ops.every(op =>
    op && typeof op.title === "string" && typeof op.description === "string" && manifest.actions.includes(op.handler) &&
    Array.isArray(op.surfaces) && op.surfaces.length > 0 && op.surfaces.every(s => s === "page" || s === "tool") &&
    validSchema(op.input) && validSchema(op.output) && (op.document === undefined ||
      (manifest.permissions.includes("document.read") && (op.document === "read" ||
        (op.document === "write" && manifest.permissions.includes("document.write"))))))
}

export function conforms(schema: Schema, value: unknown): value is Values {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== schema.required.length) return false
  return schema.required.every(key => {
    if (!Object.hasOwn(value, key)) return false
    const field = schema.properties[key]
    const v = (value as Values)[key]
    if (field.type === "integer") return typeof v === "number" && Number.isSafeInteger(v) && v >= field.minimum && v <= field.maximum
    if (field.type === "string") return typeof v === "string" && !v.includes("\0") && !/\p{Cs}/u.test(v) && [...v].length <= field.maxLength
    return typeof v === "boolean"
  }) && new TextEncoder().encode(JSON.stringify(value)).length <= 8192
}

export function documentPermissions(manifest: Manifest) {
  return manifest.api_version === 3 && manifest.permissions.includes("document.read") ? manifest.permissions : undefined
}
