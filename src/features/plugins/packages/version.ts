// Gateway only accepts a newer SemVer for install. An older version is
// selectable exclusively through its saved rollback snapshot.
export function isUpgrade(version: string, current: string) {
  function parts(value: string) {
    const clean = value.split("+", 1)[0]
    const dash = clean.indexOf("-")
    return {
      core: (dash < 0 ? clean : clean.slice(0, dash)).split("."),
      pre: dash < 0 ? [] : clean.slice(dash + 1).split("."),
    }
  }
  const left = parts(version), right = parts(current)
  const numeric = (value: string) => /^\d+$/.test(value)
  const greater = (a: string, b: string) => a.length !== b.length ? a.length > b.length : a > b
  for (let index = 0; index < 3; index++) {
    const a = left.core[index], b = right.core[index]
    if (!a || !b) return false
    if (a !== b) return greater(a, b)
  }
  if (!left.pre.length || !right.pre.length) return !left.pre.length && !!right.pre.length
  for (const [index, a] of left.pre.entries()) {
    const b = right.pre[index]
    if (!b) return true
    if (a === b) continue
    if (numeric(a) !== numeric(b)) return !numeric(a)
    return numeric(a) ? greater(a, b) : a > b
  }
  return false
}
