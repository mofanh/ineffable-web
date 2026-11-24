import { activeDockPaneId, getPane } from "@deepseek-ai/dsh-client-ui-dockkit"
import { SidebarRightTabRegistry } from "@deepseek-ai/dsh-client-ui-sidebar-right/src/client/tab-registry.ts"
import { createSidebarRightController } from "@deepseek-ai/dsh-client-ui-sidebar-right/src/client/service.ts"
import { createSidebarRightStore } from "@deepseek-ai/dsh-client-ui-sidebar-right/src/client/stores.ts"
import { i18n } from "@/lib/i18n/i18n"

export function installWorkspaceTabs(ctx) {
  const types = new SidebarRightTabRegistry(ctx)
  types.register({
    id: "ineffable.workspace-document", kind: "workspace-document", priority: "builtin",
    patterns: ["dsh-resource://workspace-file/**"], title: () => i18n.t("workbench.resources"),
  })
  const handle = createSidebarRightStore(() => ({ kind: "guide", title: i18n.t("workbench.resources") }))
  const right = createSidebarRightController(types, (address, signal) => ctx.resources.pin(address, signal), {
    autoFullscreen: () => window.innerWidth < 700,
    openWithFocus: (_session, open) => open(),
    closeWithFocus: (_session, _pane, close) => close(),
  })
  const disposeService = ctx.reflect.provide("sidebarRight", right.controller)
  let releaseActive
  return {
    open(scope, address) {
      releaseActive?.()
      const store = handle.create()
      const unadopt = right.adopt(scope, store)
      right.show(scope)
      const release = () => {
        if (releaseActive !== release) return
        releaseActive = undefined
        right.show(undefined)
        unadopt()
        right.forget(scope)
        right.controller.tabDomain.dispose()
      }
      releaseActive = release
      try {
        right.controller.openResource(address)
        const layout = store.getSnapshot().bySession[scope].layout
        const id = getPane(layout, activeDockPaneId(layout)).activeTabId
        const selected = right.controller.tabDomain.occurrence(scope, layout.tabs[id]).navigation.getSnapshot()
        return { source: ctx.resources.source(selected.address), release }
      } catch (error) { release(); throw error }
    },
    dispose() { releaseActive?.(); void disposeService() },
  }
}
