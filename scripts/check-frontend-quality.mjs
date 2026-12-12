import { spawnSync } from "node:child_process"

const npmPath = process.env.npm_execpath
if (!npmPath) throw new Error("Run npm run check:frontend-quality")

const npmRun = (...args) => [npmPath, "run", ...args]
const checks = [
  npmRun("check:auth-session"),
  npmRun("check:auth-isolation"),
  npmRun("check:password-change"),
  npmRun("check:api-resource"),
  npmRun("check:workspace-rule"),
  npmRun("check:channels"),
  npmRun("check:chunk-recovery"),
  npmRun("check:shell-performance"),
  npmRun("check:request-efficiency"),
  npmRun("check:session-sidebar"),
  npmRun("check:workbench-layout"),
  npmRun("check:admin-mobile"),
  npmRun("check:admin-editor"),
  npmRun("check:model-services"),
  npmRun("check:builtin-plugins"),
  npmRun("check:packages"),
  npmRun("check:automation-runtime"),
  npmRun("check:toast"),
  npmRun("i18n:check"),
  npmRun("check:logic-invariants"),
  npmRun("check:chat-architecture"),
  npmRun("check:chat-web-runtime"),
  npmRun("check:chat-web-integration"),
  npmRun("check:chat-browser"),
  npmRun("check:composer-settings"),
  npmRun("check:chat-window"),
  npmRun("check:input-progress"),
  npmRun("check:run-observations"),
  npmRun("check:images"),
  npmRun("lint"),
  npmRun("build"),
  npmRun("check:dsh-host"),
  npmRun("check:shell-performance", "--", "--production"),
  npmRun("check:workbench-layout", "--", "--production"),
  ["scripts/check-dsh-resource-dock.mjs"],
  npmRun("check:code-preview"),
  ["scripts/check-sandbox-terminal-browser.mjs"],
  npmRun("check:chunk-recovery", "--", "--production"),
  npmRun("build:workbench"),
  ["scripts/check-sandbox-terminal-browser.mjs"],
]

for (const args of checks) {
  const command = args[0] === npmPath ? `npm ${args.slice(1).join(" ")}` : `node ${args.join(" ")}`
  console.log(`\n> ${command}`)
  const result = spawnSync(process.execPath, args, {
    stdio: "inherit",
    env: { ...process.env, VITE_GATEWAY_API_BASE_URL: "" },
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
