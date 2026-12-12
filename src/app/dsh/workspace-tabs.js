import { activeDockPaneId, getPane } from "@deepseek-ai/dsh-client-ui-dockkit"
import { SidebarRightTabRegistry } from "@deepseek-ai/dsh-client-ui-sidebar-right/src/client/tab-registry.ts"
import { createSidebarRightController } from "@deepseek-ai/dsh-client-ui-sidebar-right/src/client/service.ts"
import { clearSidebarLayout, readSidebarLayout, writeSidebarLayout } from "@deepseek-ai/dsh-client-ui-sidebar-right/src/client/persistence.ts"
import { canCloseTab, createSidebarRightStore } from "@deepseek-ai/dsh-client-ui-sidebar-right/src/client/stores.ts"
import { openWithPaneFocus } from "@deepseek-ai/dsh-client-ui-sidebar-right/src/client/shell/close-focus.ts"
import { GUIDE_KIND } from "@deepseek-ai/dsh-client-ui-sidebar-right/src/client/contract/seed.ts"
import { guideDefinition } from "@deepseek-ai/dsh-client-ui-sidebar-right/src/client/tabs/guide/definition.ts"
import { i18n } from "@/lib/i18n/i18n"
import { targetOf } from "./resource-address"

export function installWorkspaceTabs(ctx) {
  const types = new SidebarRightTabRegistry(ctx)
  const files = () => i18n.t("workbench.files")
  const start = () => i18n.t("resourceGuide.start")
  types.register(guideDefinition(start))
  types.register({ id: "ineffable.files", kind: "files", priority: "builtin", patterns: ["dsh-resource://files/**"], title: files })
  for (const protocol of ["workspace-file", "sandbox-file", "terminal", "child", "conversation", "preview", "automation", "compaction", "plan", "machine-changes"]) {
    types.register({ id: "ineffable." + protocol, kind: protocol, priority: "builtin", patterns: ["dsh-resource://" + protocol + "/**"], title: address => {
      const target = targetOf(address)
      if (target.kind === "compaction") return i18n.t("chat.contextRecords.summary")
      if (target.kind === "plan") return i18n.t("planning.review")
      if (target.kind === "machine-changes") return i18n.t("machineChanges.title")
      if (target.kind === "conversation") return i18n.t("sessionPanel.conversationHistory")
      if (target.kind === "automation") return i18n.t("presentation.automation")
      if (target.kind === "preview") return i18n.t("sandboxPreview.card.title")
      if (target.kind === "terminal" || target.kind === "child") return i18n.t(target.kind === "terminal" ? "sessionPanel.terminal" : "sessionPanel.children")
      return target.kind === "machine" ? target.path.split("/").pop() : files()
    } })
  }
  const handle = createSidebarRightStore(() => ({ kind: GUIDE_KIND, title: start() }))
  // File tabs get their resource subscriptions when their bodies are first shown.
  const right = createSidebarRightController(types, () => {}, {
    autoFullscreen: () => window.innerWidth < 700,
    openWithFocus: (session, open) => openWithPaneFocus(document, session, open),
    closeWithFocus: (_session, _pane, close) => close(),
  })
  const disposeService = ctx.reflect.provide("sidebarRight", right.controller)
  const listeners = new Set()
  let held, snapshot = null
  const verifiedTitles = new Map()
  function publish() {
    const layout = held?.store.getSnapshot().bySession[held.key]?.layout
    snapshot = layout ? { ...layout, tabs: Object.fromEntries(Object.entries(layout.tabs).map(([id, tab]) => {
      const checked = verifiedTitles.get(id)
      if (checked && checked.address === tab.contentId) return [id, { ...tab, title: checked.title }]
      if (tab.kind === "workspace-file") return [id, { ...tab, title: files() }]
      return [id, tab]
    })) } : null
    for (const listener of listeners) listener()
  }
  function detach() {
    if (!held) return
    verifiedTitles.clear()
    held.unsubscribe()
    held.unadopt()
    right.forget(held.key)
    right.show(undefined)
    right.controller.tabDomain.dispose()
    held = undefined
  }
  function select(key) {
    if (held?.key === key) return
    detach()
    const store = handle.create(key)
    store.actions.open(key)
    const saved = store.getSnapshot().bySession[key]
    if (saved && Object.values(saved.layout.tabs).some(tab => tab.kind === "workspace-file" && tab.title !== files())) {
      const tabs = Object.fromEntries(Object.entries(saved.layout.tabs).map(([id, tab]) =>
        [id, tab.kind === "workspace-file" ? { ...tab, title: files() } : tab]))
      const sanitized = { ...saved, layout: { ...saved.layout, tabs } }
      store.store.set({ bySession: { [key]: sanitized } })
      writeSidebarLayout(key, sanitized)
    }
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
  function openAndFocus(open) {
    if (!held) return
    openWithPaneFocus(document, held.key, () => {
      open()
      return snapshot?.activePaneId
    })
  }
  return {
    select, active, getSnapshot: (scope = held?.key) => scope === held?.key ? snapshot : null,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    open(address, { focus, ...placement } = {}) {
      const open = () => {
        if (address === "sidebar://files") right.controller.openTab("files", placement)
        else right.controller.openResource(address, placement)
      }
      if (focus) openAndFocus(open)
      else open()
    },
    openGuide(paneId) {
      openAndFocus(() => right.controller.openTab(GUIDE_KIND, { paneId, revealIfOpened: false }))
    },
    openFilesShortcut(element) {
      const target = right.controller.commandTarget(element)
      if (target) right.controller.openTabFromTarget("files", target)
    },
    canClose(tabId) {
      const surface = held?.store.getSnapshot().bySession[held.key]
      return !!surface && canCloseTab(surface, tabId)
    },
    action(name, ...args) { if (held) held.store.actions[name](held.key, ...args) },
    close(tabId, scope = held?.key, address) {
      if (!scope) return
      const store = held?.key === scope ? held.store : handle.create(scope)
      const surface = store.getSnapshot().bySession[scope]
      const tab = surface?.layout.tabs[tabId]
      if (!tab || (address !== undefined && address !== tab.contentId) || !canCloseTab(surface, tabId)) return
      if (held?.key === scope) right.controller.closeIn(scope, tabId)
      else store.actions.closeTab(scope, tabId)
    },
    restrict(workspace, object, version) {
      let changed = false
      for (const [id, { address }] of verifiedTitles) {
        const target = targetOf(address)
        if (target.kind === "document" && target.workspace === workspace && (!object || target.object === object) && (!version || target.version === version)) {
          verifiedTitles.delete(id)
          changed = true
        }
      }
      if (changed) publish()
    },
    title(scope, id, title) {
      if (scope !== held?.key) return
      const tab = held.store.getSnapshot().bySession[scope]?.layout.tabs[id]
      if (!tab) return
      const old = verifiedTitles.get(id)
      if (title) {
        if (old?.address === tab.contentId && old.title === title) return
        verifiedTitles.set(id, { address: tab.contentId, title })
      } else if (!verifiedTitles.delete(id)) return
      publish()
    },
    measure(rule) { if (held) right.measure(held.key, rule) },
    activeDock() { return snapshot && activeDockPaneId(snapshot) },
    discard(key) {
      if (key === held?.key) { detach(); publish() }
      clearSidebarLayout(key)
    },
    promote(from, to) {
      const surface = held?.key === from ? held.store.getSnapshot().bySession[from] : readSidebarLayout(from)
      if (!surface) return
      clearSidebarLayout(from)
      if (held?.key === to) {
        // Do not replace any file the user has opened since admission started.
        if (Object.keys(snapshot.tabs).length) return
        held.store.store.set({ bySession: { [to]: surface } })
      } else {
        const saved = readSidebarLayout(to)
        if (saved && Object.keys(saved.layout.tabs).length) return
      }
      writeSidebarLayout(to, surface)
    },
    dispose() { detach(); listeners.clear(); void disposeService() },
  }
}
