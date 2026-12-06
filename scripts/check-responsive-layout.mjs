import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { dshSources } from "./dsh-sources.mjs"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

import {
  DESKTOP_LAYOUT_BREAKPOINT,
  isCompactLayoutWidth,
} from "../src/hooks/use-compact-layout.ts"

function source(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
}

const sidebar = source("src/components/ui/sidebar.tsx")
const appShell = source("src/app/app-shell.tsx")

assert.equal(DESKTOP_LAYOUT_BREAKPOINT, 1024)
assert.equal(isCompactLayoutWidth(0), true)
assert.equal(isCompactLayoutWidth(767), true)
assert.equal(isCompactLayoutWidth(1023), true)
assert.equal(isCompactLayoutWidth(1024), false)
assert.equal(isCompactLayoutWidth(1440), false)

assert.match(sidebar, /useIsCompactLayout/)
assert.doesNotMatch(sidebar.split("function SidebarTrigger")[0], /hidden lg:block|hidden[^"\n]*lg:flex/, "presentation owner, not a second CSS breakpoint, decides desktop visibility")
assert.match(appShell, /frame\.geometry\(state\)/)
assert.match(sidebar, /independentCompact/)
assert.match(sidebar, /state === "expanded" \|\| collapsible === "icon" \? "docked"/)
assert.match(sidebar, /data-compact="true"/)
assert.match(
  sidebar,
  /compactMode === "full"[\s\S]*?width: "100vw",[\s\S]*?maxWidth: "none"/,
  "Compact full sidebars must override Sheet's responsive drawer width cap"
)
assert.doesNotMatch(
  sidebar,
  /useIsMobile|isMobile|openMobile|setOpenMobile|mobileMode|data-mobile/
)
assert.doesNotMatch(
  sidebar,
  /\b(?:sm|md):(block|flex|peer-data|after|opacity)/,
  "Sidebar interaction styles must not activate below the desktop boundary"
)
assert.match(appShell, /<FrameSeats\.Provider/)
assert.doesNotMatch(appShell, /NativeShell|useWorkbenchLayout/)
assert.match(appShell, /data-slot="chat-workbench"/)
assert.match(appShell, /data-slot="resource-workbench"/)
assert.equal((appShell.match(/<ChatWorkbench /g) ?? []).length, 1, "one persistent chat mount")
assert.match(appShell, /showResource \? "flex" : "hidden"/)
assert.doesNotMatch(appShell, /isRightSidebarOpen|useRightSidebarResize/, "chat availability is not a sidebar preference")
assert.match(sidebar, /if \(!keyboardShortcut\)/)

// The compact-content boundary stays 1024; navigation presentation is independently 768.
const { computeColumns, SIDEBAR_DRAWER_BREAKPOINT, SIDEBAR_AUTO_COLLAPSE } =
  await import(pathToFileURL(join(dshSources(process.cwd())["@deepseek-ai/dsh-client-ui-layout"], "client/columns.ts")).href)
assert.equal(SIDEBAR_DRAWER_BREAKPOINT, 768)
assert.equal(SIDEBAR_AUTO_COLLAPSE, 1024)
assert.deepEqual(computeColumns(1440, 280, 648), { sidebar: 280, center: 512, rightbar: 648 })
for (const width of [320, 390, 768, 1024, 1440, 2560]) {
  for (const preferred of [0, 264, 280, 420]) {
    const c = computeColumns(width, width < 768 ? 0 : preferred, width * .45, width < 768 ? 0 : 56)
    assert.equal(c.sidebar + c.center + c.rightbar, width)
    if (c.rightbar) assert.ok(c.center >= 400 && c.rightbar >= 300)
  }
}
assert.equal((appShell.match(/<Outlet\s*\/>/g) ?? []).length, 1, "one stable routed surface")
assert.doesNotMatch(appShell, /w-\[44%\]|min-w-96/)
console.log("responsive layout checks passed")
