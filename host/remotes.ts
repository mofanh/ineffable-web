import { AsyncLocalStorage } from "node:async_hooks"
import { Context, Service } from "@deepseek-ai/cordis"
import RemoteGateway from "@deepseek-ai/dsh-api-gateway"
import RemoteAccess from "@deepseek-ai/dsh-api-remote-access"
import { Peer } from "@deepseek-ai/dsh-client-connection"
import { bindTypertRemote, Remote } from "@deepseek-ai/dsh-typert-protocol"
import Registry from "@deepseek-ai/dsh-typert-registry"
import { z } from "zod"

type Arguments = Record<string, string>
type SendInput = Record<string, unknown> & { conversation_id: string; content: string }
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const options = { run_id: uuid.optional(), after_seq: z.string().regex(/^\d+$/).optional() }
const version = z.strictObject({ version_id: uuid })
const schemas = {
  session: {
    prompt: z.looseObject({ conversation_id: uuid, content: z.string() }),
    follow: z.strictObject({ conversation_id: uuid, ...options }),
    history: z.strictObject({ conversation_id: uuid, before: z.string().optional(), limit: z.string().regex(/^\d+$/).optional() }),
  },
  workspace: {
    stat: z.strictObject({ object_id: uuid, version_id: uuid.optional() }),
    content: version, raw: version.extend({ download: z.enum(["true", "false"]).optional() }), image: version, preview: version,
  },
}
type Namespace = keyof typeof schemas
const calls = new AsyncLocalStorage<{ origin: string; headers: Headers; signal: AbortSignal }>()
const actions = Object.entries(schemas).flatMap(([ns, methods]) => Object.keys(methods).map(method => `${ns}/${method}` as const))

declare module "@deepseek-ai/dsh-typert-protocol" {
  interface PrincipalMap { ineffable: { kind: "ineffable"; userId: string } }
}

function forward(path: string, query?: Arguments, body?: SendInput) {
  const call = calls.getStore()
  if (!call) throw new Error("No authenticated Gateway call")
  const url = new URL("/gateway/v1/" + path, call.origin)
  if (query) url.search = new URLSearchParams(query).toString()
  return fetch(url, { headers: call.headers, method: body ? "POST" : "GET", body: body && JSON.stringify(body), redirect: "error", signal: call.signal })
}

class SessionRemote extends Service {
  readonly typertRemote
  constructor(ctx: Context) { super(ctx, "session"); this.typertRemote = bindTypertRemote(this, "session") }
  @Remote prompt(input: SendInput) { return forward("conversations/send", undefined, input) }
  @Remote follow(input: Arguments) { return forward("conversations/subscribe", input) }
  @Remote history(input: Arguments) { return forward("conversations/messages", input) }
}

class WorkspaceRemote extends Service {
  readonly typertRemote
  constructor(ctx: Context) { super(ctx, "workspace"); this.typertRemote = bindTypertRemote(this, "workspace") }
  @Remote stat({ object_id, ...query }: Arguments) { return forward(`workspace-objects/${object_id}`, query) }
  @Remote content(input: Arguments) { return forward(`workspace-object-versions/${input.version_id}/content`) }
  @Remote raw({ version_id, ...query }: Arguments) { return forward(`workspace-object-versions/${version_id}/raw`, query) }
  @Remote image(input: Arguments) { return forward(`workspace-object-versions/${input.version_id}/image`) }
  @Remote preview(input: Arguments) { return forward(`workspace-object-versions/${input.version_id}/image-preview`) }
}

export async function createWorkbenchHost(origin: string) {
  const base = new URL(origin)
  if (!["http:", "https:"].includes(base.protocol) || base.href !== base.origin + "/") throw Error("INEFFABLE_GATEWAY_ORIGIN must be an HTTP origin")
  const ctx = new Context()
  await ctx.plugin(Registry)
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(RemoteGateway)
  new SessionRemote(ctx)
  new WorkspaceRemote(ctx)
  ctx.typert.register({
    package: "ineffable-workbench", face: "host", schemas: [], model: { services: [], events: [], objects: [] },
    invocations: Object.entries(schemas).flatMap(([namespace, methods]) => Object.entries(methods).map(([method, schema]) => ({
      id: `ineffable-workbench#${namespace}/${method}`, service: namespace, namespace, method,
      invocation: { kind: "direct" as const },
      parameters: [{ name: "input", wire: "input", source: "json" as const, codec: { mode: "strict" as const, typeSymbol: "GatewayInput", create: () => schema } }],
      result: { mode: "strict" as const, typeSymbol: "Response", create: () => z.instanceof(Response) },
    }))),
  })
  ctx.remoteAccess.registerPolicy("ineffable", { bindings: () => [{
    role: { resource: "global", name: "workbench", actions }, resource: { kind: "global" },
  }] })
  return {
    dispose: () => ctx.fiber.dispose(),
    async dispatch(namespace: Namespace, method: string, input: unknown, headers: Headers, signal: AbortSignal, consume: (result: Response) => Promise<void>) {
      const authorization = headers.get("authorization")
      if (!authorization?.startsWith("Bearer ")) return consume(new Response(null, { status: 401 }))
      const identityHeaders = new Headers({ authorization })
      const workspace = headers.get("x-tenant-id")
      if (workspace) identityHeaders.set("x-tenant-id", workspace)
      const me = await fetch(new URL("/gateway/v1/auth/me", base), { headers: identityHeaders, redirect: "error", signal })
      if (!me.ok) return consume(me)
      const identity = await me.json() as { user?: { id?: string } }
      const userId = uuid.safeParse(identity.user?.id)
      if (!userId.success) return consume(new Response(null, { status: 502 }))
      const peer = new Peer(ctx, { principal: { kind: "ineffable", userId: userId.data }, interactions: "none" })
      try {
        const response = await calls.run({ origin: base.origin, headers, signal }, () =>
          ctx.typertGateway.invoke({ namespace, method, args: { input }, peer, signal }))
        if (!(response instanceof Response)) throw Error("Gateway returned an invalid response")
        await consume(response)
      } finally { await peer.dispose() }
    },
    recognizes(namespace: string, method: string): namespace is Namespace {
      return Object.hasOwn(schemas, namespace) && Object.hasOwn(schemas[namespace as Namespace], method)
    },
  }
}
