import { build } from "esbuild"
import path from "node:path"
import { dshSources } from "./dsh-sources.mjs"

const sources = dshSources()
await build({
  entryPoints: ["host/main.ts"], outfile: "dist-host/main.mjs", format: "esm", bundle: true,
  target: "node22", platform: "node", packages: "external",
  plugins: [{ name: "pinned-dsh-host", setup(builder) {
    builder.onResolve({ filter: /^@deepseek-ai\// }, ({ path: specifier }) => {
      const [, name, subpath] = /^(@deepseek-ai\/[^/]+)(?:\/(.*))?$/.exec(specifier)
      if (!Object.hasOwn(sources, name)) return
      const file = subpath ? subpath.replace(/^src\//, "") : name.endsWith("client-connection") ? "peer.ts" : "index.ts"
      return { path: path.join(sources[name], path.extname(file) ? file : file + ".ts") }
    })
  } }],
})
