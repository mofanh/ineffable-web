import { activeDockPaneId, getPane } from "@deepseek-ai/dsh-client-ui-dockkit"
import { SidebarRightTabRegistry } from "@deepseek-ai/dsh-client-ui-sidebar-right/src/client/tab-registry.ts"
import { createSidebarRightController } from "@deepseek-ai/dsh-client-ui-sidebar-right/src/client/service.ts"
import { clearSidebarLayout, writeSidebarLayout } from "@deepseek-ai/dsh-client-ui-sidebar-right/src/client/persistence.ts"
import { createSidebarRightStore } from "@deepseek-ai/dsh-client-ui-sidebar-right/src/client/stores.ts"
import { i18n } from "@/lib/i18n/i18n"
import { targetOf } from "./resource-address"

export function installWorkspaceTabs(ctx) {
  const types = new SidebarRightTabRegistry(ctx)
  const files = () => i18n.t("workbench.files")
  types.register({ id: "ineffable.files", kind: "files", priority: "builtin", patterns: ["dsh-resource://files/**"], title: files })
  for (const protocol of ["workspace-file", "sandbox-file", "terminal", "child"]) {
    types.register({ id: "ineffable." + protocol, kind: protocol, priority: "builtin", patterns: ["dsh-resource://" + protocol + "/**"], title: address => {
      const target = targetOf(address)
      if (target.kind === "terminal" || target.kind === "child") return i18n.t(target.kind === "terminal" ? "sessionPanel.terminal" : "sessionPanel.children")
      return target.kind === "machine" ? target.path.split("/").pop() : files()
    } })
  }
  const handle = createSidebarRightStore(() => ({ kind: "files", title: files() }))
  // A mounted document subscribes to resources.source. A tab retained only as a descriptor
  // must not keep a stream, file contents, an image URL or a revalidation timer alive.
  const right = createSidebarRightController(types, () => {}, {
    autoFullscreen: () => window.innerWidth < 700,
    openWithFocus: (_session, open) => open(),
    closeWithFocus: (_session, _pane, close) => close(),
  })
  const disposeService = ctx.reflect.provide("sidebarRight", right.controller)
  const listeners = new Set()
  let held, snapshot = null
  const draftStores = new Map()
  function publish() {
    snapshot = held?.store.getSnapshot().bySession[held.key]?.layout ?? null
    for (const listener of listeners) listener()
  }
  function detach() {
    if (!held) return
    held.unsubscribe()
    held.unadopt()
    right.forget(held.key)
    right.show(undefined)
    right.controller.tabDomain.dispose()
    held = undefined
  }
  function select(key, draft) {
    if (held?.key === key) return
    detach()
    const store = draft ? draftStores.get(key) ?? handle.create() : handle.create(key)
    if (draft) draftStores.set(key, store)
    store.actions.open(key)
    const unadopt = right.adopt(key, store)
    right.show(key)
    held = { key, store, unadopt, unsubscribe: store.subscribe(publish) }
    publish()
  }
  function active() {
    if (!snapshot) return
    const pane = getPane(snapshot, snapshot.activePaneId)
    return snapshot.tabs[pane.activeTabId]
  }
  return {
    select, active, getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    open(address, options) {
      if (address === "sidebar://files") right.controller.openTab("files", options)
      else right.controller.openResource(address, options)
    },
    action(name, ...args) { if (held) held.store.actions[name](held.key, ...args) },
    close(tabId) { if (held) right.controller.closeIn(held.key, tabId) },
    title(scope, id, title) {
      if (scope !== held?.key) return
      const value = held.store.getSnapshot()
      const surface = value.bySession[scope]
      const tab = surface.layout.tabs[id]
      if (!tab || tab.title === title) return
      const layout = { ...surface.layout, tabs: { ...surface.layout.tabs, [id]: { ...tab, title } } }
      held.store.store.set({ bySession: { [scope]: { ...surface, layout } } })
    },
    measure(rule) { if (held) right.measure(held.key, rule) },
    activeDock() { return snapshot && activeDockPaneId(snapshot) },
    discard(key) {
      if (key === held?.key) { detach(); publish() }
      draftStores.delete(key)
      clearSidebarLayout(key)
    },
    promote(from, to) {
      const surface = draftStores.get(from)?.getSnapshot().bySession[from]
      if (!surface) return
      draftStores.delete(from)
      if (held?.key === to) {
        // Do not replace any file the user has opened since admission started.
        if (Object.keys(snapshot.tabs).length) return
        held.store.store.set({ bySession: { [to]: surface } })
      } else writeSidebarLayout(to, surface)
    },
    dispose() { detach(); draftStores.clear(); listeners.clear(); void disposeService() },
  }
}
