// Use a disposable Gateway, a Sandbox HTTP fixture with a WebSocket echo at /echo, and two HTTPS workbench origins.
import assert from "node:assert/strict"
import { chromium } from "playwright-core"

function required(name) {
  assert.ok(process.env[name], name + " is required")
  return process.env[name]
}
const api = new URL("/gateway/v1/", required("WORKBENCH_SMOKE_URL")).href
const browser = await chromium.launch({ executablePath: required("CHROME_PATH"), headless: true,
  args: process.env.WORKBENCH_SMOKE_BROWSER_HOST_RULES ? ["--no-proxy-server", "--host-resolver-rules=" + process.env.WORKBENCH_SMOKE_BROWSER_HOST_RULES] : [],
})
try {
  const context = await browser.newContext({ ignoreHTTPSErrors: process.env.WORKBENCH_SMOKE_LOCAL_TLS === "1" })
  const auth = async account => {
    const response = await context.request.post(api + "auth/login", { data: {
      email: required("WORKBENCH_SMOKE_" + account + "_EMAIL"), password: required("WORKBENCH_SMOKE_" + account + "_PASSWORD"),
    } })
    assert.equal(response.status(), 200)
    return { Authorization: "Bearer " + (await response.json()).tokens.access_token }
  }
  const headers = await auth("OWNER")
  const other = await auth("OTHER")
  const exposed = await context.request.post(api + "sandbox/exposures", { headers, data: {
    environment_id: required("WORKBENCH_SMOKE_ENVIRONMENT"), port: Number(required("WORKBENCH_SMOKE_PREVIEW_PORT")), ttl_seconds: 300,
  } })
  assert.equal(exposed.status(), 201)
  const { exposure_id: id, preview_url: clean } = await exposed.json()
  assert.ok(id && clean)
  const sessions = api + "sandbox/exposures/" + id + "/session"
  assert.equal((await context.request.post(sessions, { headers: other })).status(), 404)
  for (const relation of ["SAME_SITE", "CROSS_SITE"]) {
    const page = await context.newPage()
    await page.goto(required("WORKBENCH_SMOKE_" + relation + "_URL"))
    const response = await context.request.post(sessions, { headers })
    assert.equal(response.status(), 200)
    const { launch_url: launch } = await response.json()
    const bootstrap = page.waitForResponse(r => r.url() === launch)
    await page.evaluate(url => {
      const frame = document.createElement("iframe")
      frame.sandbox = "allow-forms allow-scripts allow-same-origin"
      frame.referrerPolicy = "no-referrer"
      frame.src = url
      document.body.append(frame)
    }, launch)
    const res = await bootstrap
    const cookies = await res.headerValue("set-cookie")
    assert.match(cookies, relation === "SAME_SITE" ? /SameSite=Lax/i : /Partitioned/i)
    await page.frameLocator("iframe").getByTestId("private-preview-asset").getByText("Private asset loaded").waitFor()
    const preview = page.frames().find(f => f.parentFrame())
    assert.equal(preview?.url(), clean)
    const socketUrl = new URL("/echo", clean)
    socketUrl.protocol = "wss:"
    const echo = url => new Promise((resolve, reject) => {
      const socket = new WebSocket(url)
      const timeout = setTimeout(() => { socket.close(); reject(new Error("Private preview WebSocket timed out")) }, 10000)
      socket.onopen = () => socket.send("preview echo")
      socket.onmessage = event => { clearTimeout(timeout); socket.close(); resolve(event.data) }
      socket.onerror = () => { clearTimeout(timeout); resolve(null) }
    })
    assert.equal(await preview.evaluate(echo, socketUrl.href), "preview echo")
    assert.equal(await page.evaluate(echo, socketUrl.href), null, "the embedding page is outside the preview's origin")
    const replay = await context.newPage()
    assert.equal((await replay.goto(launch)).status(), 401, "launch tickets are single-use")
    await replay.close()
    await page.close()
  }
  assert.ok((await context.request.post(api + "sandbox/exposures/" + id + "/stop", { headers })).ok())
  console.log("Private Sandbox preview passed for same-site and cross-site frames, authenticated assets, WebSocket echo, ticket replay and foreign-account denial.")
} finally { await browser.close() }
