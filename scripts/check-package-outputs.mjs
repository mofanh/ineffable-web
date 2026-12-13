import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { decodeServiceResult } from "../src/features/plugins/packages/service-output.ts"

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
