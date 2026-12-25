import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { decodeServiceResult } from "../src/features/plugins/packages/service-output.ts"
import { supports, conforms, documentPermissions } from "../src/features/plugins/packages/typed.ts"

const readCases = path => JSON.parse(readFileSync(path, "utf8"))
const cases = readCases(new URL("./package-service-output.json", import.meta.url))
// A checkout on its own uses the pinned SDK cases. Paired CI also checks for drift.
if (process.env.INEFFABLE_SERVICE_OUTPUT_CASES) {
  assert.deepEqual(cases, readCases(process.env.INEFFABLE_SERVICE_OUTPUT_CASES))
}
assert.ok(cases.length)
for (const [type, value, valid] of cases) {
  assert.equal(decodeServiceResult(type, value)?.kind, valid ? type : undefined, JSON.stringify([type, value]))
}
console.log("Package service output checks passed", cases.length)

const schema = {
  type: "object", additionalProperties: false, required: ["label", "quantity", "active"],
  properties: { label: { type: "string", maxLength: 4 }, quantity: { type: "integer", minimum: -2, maximum: 8 }, active: { type: "boolean" } },
}
const sample = { label: "你好A🦀", quantity: -2, active: false }
assert(conforms(schema, sample))
for (const patch of [{ label: "你好A🦀e" }, { label: "\ud800" }, { label: "\0" }, { quantity: 9 }, { quantity: -3 },
  { quantity: "1" }, { active: "false" }, { active: null }, { extra: true }]) assert(!conforms(schema, { ...sample, ...patch }))
assert(!conforms(schema, {}))
assert(!supports({ api_version: 4 }))
assert(!supports({ api_version: 3, operations: {} }))
const operation = { title: "Test", description: "Test", surfaces: ["page"], handler: "run", input: schema, output: schema }
const projection = { api_version: 3, operations: { "test.run": operation }, slots: ["page"], actions: ["run"],
  permissions: ["compute"], dependencies: [], runtime: "isolated-js@1" }
assert(supports(projection))
assert.equal(documentPermissions(projection), undefined)
assert(!supports({ ...projection, operations: { "test.run": { ...operation, input: "DirectoryRef" } } }))
assert(!supports({ ...projection, operations: { "test.run": { ...operation, document: "write" } } }))
const permissions = ["compute", "document.read", "document.write"]
assert.deepEqual(documentPermissions({ ...projection, permissions }), permissions)
console.log("Typed operation projection and output limits passed")
