import path from "path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { dshSources } from "./scripts/dsh-sources.mjs"

const sources = dshSources(__dirname)
const clientSources = Object.entries(sources).filter(([name]) => name.startsWith("@deepseek-ai/dsh-client-") || name.includes("/dsh-util-") || ["@deepseek-ai/cordis", "@deepseek-ai/cosmokit"].includes(name))


// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The dock and Markdown renderer share React with the application on the first lazy navigation.
  optimizeDeps: {
    include: [
      "use-sync-external-store/shim/with-selector", "picomatch/posix",
      "@deepseek-ai/dsh-client-ui-slots", "@deepseek-ai/dsh-util-code-language",
      "@deepseek-ai/dsh-client-ui-primitives/src/keyboard-composition.ts",
      "debug", "diff", "@deepseek-ai/dsh-client-store", "@deepseek-ai/dsh-util-values", "@deepseek-ai/dsh-util-workspace-path",
      ...["clipboard", "darwin-desktop", "file-size", "icons/artwork", "markdown/plain-text", "relative-time", "useRowDragPreview"].map(
        name => "@deepseek-ai/dsh-client-ui-primitives/src/" + name + ".ts"
      ),
      "@deepseek-ai/dsh-client-ui-primitives/src/focus.ts",
      "@deepseek-ai/dsh-client-ui-primitives/src/useModalLayer.ts",
    ],
  },
  define: { "process.env.DSH_CLIENT_TITLE": JSON.stringify("Ineffable"), "process.env.DSH_CLIENT_VERSION": "undefined", "process.env.DSH_CLIENT_COMMIT_HASH": "undefined", "process.env.DSH_CLIENT_GIT_DIRTY": "undefined" },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.endsWith("/src/lib/i18n/resources.ts")) {
            return "i18n-resources"
          }
        },
      },
    },
  },
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: [
      { find: /^@deepseek-ai\/dsh-client-ui-dockkit$/, replacement: path.join(sources["@deepseek-ai/dsh-client-ui-dockkit"], "index.ts") },
      { find: /^@deepseek-ai\/dsh-client-ui-primitives$/, replacement: path.resolve(__dirname, "src/app/dsh/document-primitives.js") },
      ...clientSources.flatMap(([name, dir]) => [
        { find: new RegExp("^" + name + "/src/(.*)$"), replacement: dir + "/$1" },
        { find: new RegExp("^" + name + "$"), replacement: path.join(dir, "index.ts") },
      ]),
      { find: "@", replacement: path.resolve(__dirname, "./src") },
    ],
  },
  server: {
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8080",
        changeOrigin: true,
      },
      "/workbench": {
        target: process.env.WORKBENCH_HOST_ORIGIN ?? "http://127.0.0.1:8790",
      },
      "/gateway": {
        target: process.env.INEFFABLE_GATEWAY_ORIGIN ?? "http://127.0.0.1:8787",
        changeOrigin: true,
        ws: true,
      },
      "/events": {
        target: process.env.INEFFABLE_GATEWAY_ORIGIN ?? "http://127.0.0.1:8787",
        changeOrigin: true,
      },
    },
  },
})
