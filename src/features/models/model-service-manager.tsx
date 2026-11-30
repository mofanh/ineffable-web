import * as React from "react";
import { useTranslation } from "react-i18next";
import { PlusIcon, ServerIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuthSession } from "@/features/auth/app-session";
import { listAdminPlans } from "@/lib/api/api-client";
import { captureAuthSession } from "@/lib/api/auth-session-runtime";
import { normalizeAppError } from "@/lib/app/api-errors";
import { invalidateApiResourceCache } from "@/lib/app/api-resource-cache";
import { useApiResource } from "@/lib/app/use-api-resource";
import {
  configureModelService,
  listModelServices,
  protocols,
  type ConfigureService,
  type ModelService,
  type Protocol,
  type ServiceScope,
} from "./api/model-services";

type Editor = {
  requestId: string;
  service: ModelService | null;
  name: string;
  protocol: Protocol;
  base: string;
  key: string;
  clear: boolean;
};
type Selection = { service: ModelService; ids: Set<string>; plan: string };
const editorFor = (service: ModelService | null): Editor => ({
  requestId: crypto.randomUUID(),
  service,
  name: service?.name ?? "",
  protocol: service?.protocol ?? "openai_compatible",
  base: service?.base_url ?? protocols.openai_compatible[1],
  key: "",
  clear: false,
});
const selectionFor = (service: ModelService): Selection => ({
  service,
  ids: new Set(service.models),
  plan: "",
});
const selectClass =
  "h-9 rounded-md border border-input bg-background px-2 text-sm";
const labelClass = "grid gap-1 text-sm";

export function ModelServiceManager({ scope }: { scope: ServiceScope }) {
  const { accessToken, currentSessionId } = useAuthSession();
  return accessToken ? (
    <Manager
      key={JSON.stringify([scope, currentSessionId])}
      scope={scope}
      token={accessToken}
      sessionId={currentSessionId}
    />
  ) : null;
}

function Manager({
  scope,
  token,
  sessionId,
}: {
  scope: ServiceScope;
  token: string;
  sessionId: string | null;
}) {
  const { t } = useTranslation();
  const load = React.useCallback(
    () => listModelServices(scope, token),
    [scope, token],
  );
  const resource = useApiResource({
    enabled: true,
    cacheKey: ["model-services", scope, sessionId],
    load,
  });
  const loadPlans = React.useCallback(() => listAdminPlans(token), [token]);
  const plans = useApiResource({
    enabled: scope === "platform",
    cacheKey: ["model-service-plans", sessionId],
    load: loadPlans,
  });
  const [editor, setEditor] = React.useState<Editor | null>(null);
  const [selection, setSelection] = React.useState<Selection | null>(null);
  const [removing, setRemoving] = React.useState(false);
  const [working, setWorking] = React.useState(false);
  const [error, setError] = React.useState("");
  const [search, setSearch] = React.useState("");
  const mounted = React.useRef(false);
  const inFlight = React.useRef(false);
  React.useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const services = resource.data?.services ?? [];
  const choose = (service: ModelService) => {
    setEditor(null);
    setSelection(selectionFor(service));
    setSearch("");
    setRemoving(false);
    setError("");
  };
  const edit = (service: ModelService | null) => {
    setEditor(editorFor(service));
    setSelection(null);
    setRemoving(false);
    setError("");
  };
  const invalidate = () => {
    invalidateApiResourceCache(["chat-model-profiles", sessionId, token]);
    invalidateApiResourceCache(["model-center-profiles", sessionId]);
    invalidateApiResourceCache(["system-models", sessionId]);
    invalidateApiResourceCache(["automation-runtime-choices", token, true]);
    invalidateApiResourceCache(["automation-runtime-choices", token, false]);
  };
  const run = async (work: () => Promise<void>) => {
    if (inFlight.current) return;
    const ownsSession = captureAuthSession(token, sessionId ?? undefined);
    inFlight.current = true;
    setWorking(true);
    setError("");
    try {
      await work();
    } catch (e) {
      if (mounted.current && ownsSession()) {
        const failure = normalizeAppError(e, { fallbackMessage: t("modelServices.failed") });
        setError(failure.message);
        if (failure.status === 409 || failure.status === 404) {
          const id = editor?.service?.id ?? selection?.service.id;
          const current = await resource.reload();
          if (!mounted.current || !ownsSession() || !current) return;
          const updated = current.services.find((service) => service.id === id);
          if (updated) {
            choose(updated);
            setError(t("modelServices.changed"));
          } else if (id) {
            setEditor(null);
            setSelection(null);
            setRemoving(false);
          }
        }
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setWorking(false);
    }
  };
  const mutate = async (action: ConfigureService) => {
    const ownsSession = captureAuthSession(token, sessionId ?? undefined);
    const { id, service } = await configureModelService(scope, token, action);
    if (!ownsSession()) return undefined;
    if (action.action !== "discover") invalidate();
    if (!mounted.current) {
      invalidateApiResourceCache(["model-services", scope, sessionId]);
      return undefined;
    }
    const target = id ?? ("id" in action ? action.id : null);
    resource.setData((current) => {
      const services = current?.services ?? [];
      const hasTarget = services.some((entry) => entry.id === target);
      return {
        services: hasTarget
          ? services.flatMap((entry) => entry.id === target ? (service ? [service] : []) : [entry])
          : service ? [...services, service] : services,
      };
    });
    return service;
  };
  const discover = async (service: ModelService) => {
    const latest = await mutate({
      action: "discover",
      id: service.id,
      revision: service.revision,
    });
    if (latest) choose(latest);
  };
  const save = async () => {
    if (!editor) return;
    const base = editor.base.trim();
    const cfg = {
      name: editor.name.trim() || new URL(base).host,
      protocol: editor.protocol,
      base_url: base,
      api_key: editor.clear ? "" : editor.key.trim() || undefined,
    };
    const current = editor.service;
    const saved = await mutate(
      current
        ? {
            ...cfg,
            action: "update",
            id: current.id,
            revision: current.revision,
          }
        : { ...cfg, action: "create", request_id: editor.requestId },
    );
    if (saved) choose(saved);
  };
  const applySelection = async () => {
    if (!selection) return;
    const { service, ids, plan } = selection;
    const updated = await mutate({
      action: "select",
      id: service.id,
      revision: service.revision,
      models: [...ids],
      plan_id: plan || undefined,
    });
    if (updated) choose(updated);
  };
  const remove = async () => {
    if (!selection) return;
    const removed = await mutate({
      action: "remove",
      id: selection.service.id,
      revision: selection.service.revision,
    });
    if (removed === null && mounted.current) {
      setSelection(null);
      setRemoving(false);
    }
  };
  const candidates = selection
    ? new Map([
        ...selection.service.models.map((id) => [id, id] as const),
        ...selection.service.candidates.map(
          (c) => [c.id, c.name || c.id] as const,
        ),
      ])
    : new Map<string, string>();
  return (
    <section
      id={scope + "-model-services"}
      aria-label={t(`modelServices.${scope}Title`)}
      className="space-y-4 rounded-xl border p-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t(`modelServices.${scope}Title`)}</h2>
        <Button
          type="button"
          variant="outline"
          disabled={working}
          onClick={() => edit(null)}
        >
          <PlusIcon />
          {t("modelServices.add")}
        </Button>
      </header>
      {services.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {services.map((service) => (
            <Button
              key={service.id}
              type="button"
              variant={
                selection?.service.id === service.id ||
                editor?.service?.id === service.id
                  ? "secondary"
                  : "ghost"
              }
              disabled={working}
              onClick={() => choose(service)}
            >
              <ServerIcon />
              {service.name}
            </Button>
          ))}
        </div>
      )}
      {editor && (
        <form
          className="grid max-w-xl gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(save);
          }}
        >
          <fieldset disabled={working} className="grid gap-3">
            <label className={labelClass}>
              {t("modelServices.address")}
              <Input
                type="url"
                required
                value={editor.base}
                onChange={(e) => setEditor({ ...editor, base: e.target.value })}
              />
            </label>
            <label className={labelClass}>
              {t("modelServices.key")}
              <Input
                type="password"
                autoComplete="new-password"
                maxLength={1024}
                value={editor.key}
                disabled={editor.clear}
                placeholder={
                  editor.service?.has_key
                    ? t("modelServices.keepKey")
                    : undefined
                }
                onChange={(e) => setEditor({ ...editor, key: e.target.value })}
              />
            </label>
            {editor.service?.has_key && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={editor.clear}
                  onChange={(e) =>
                    setEditor({ ...editor, clear: e.target.checked, key: "" })
                  }
                />
                {t("modelServices.clearKey")}
              </label>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={labelClass}>
                {t("modelServices.protocol")}
                <select
                  className={selectClass}
                  value={editor.protocol}
                  onChange={(e) => {
                    const protocol = e.target.value as Protocol;
                    setEditor({
                      ...editor,
                      protocol,
                      base: editor.base === protocols[editor.protocol][1] ? protocols[protocol][1] : editor.base,
                    });
                  }}
                >
                  {Object.entries(protocols).map(([id, [name]]) => (
                    <option key={id} value={id}>{name}</option>
                  ))}
                </select>
              </label>
              <label className={labelClass}>
                {t("modelServices.name")}
                <Input
                  maxLength={128}
                  value={editor.name}
                  onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                />
              </label>
            </div>
            <div className="flex gap-2">
              <Button type="submit">{t("modelServices.saveDiscover")}</Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  editor.service ? choose(editor.service) : setEditor(null)
                }
              >
                {t("modelServices.cancel")}
              </Button>
            </div>
          </fieldset>
        </form>
      )}
      {selection && (
        <fieldset className="space-y-3" disabled={working}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-auto break-all text-sm text-muted-foreground">
              {protocols[selection.service.protocol][0]} ·{" "}
              {selection.service.base_url}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void run(() => discover(selection.service))}
            >
              {t("modelServices.discover")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => edit(selection.service)}
            >
              {t("modelServices.edit")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setRemoving(!removing)}
            >
              {t("modelServices.remove")}
            </Button>
          </div>
          {removing && (
            <div role="alert" className="flex items-center gap-2 text-sm">
              {t("modelServices.removeConfirm")}
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => void run(remove)}
              >
                {t("modelServices.remove")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setRemoving(false)}
              >
                {t("modelServices.cancel")}
              </Button>
            </div>
          )}
          {candidates.size > 0 ? (
            <>
              <Input
                aria-label={t("modelServices.filter")}
                placeholder={t("modelServices.filter")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="max-h-64 space-y-1 overflow-y-auto">
                {Array.from(candidates)
                  .filter(([id, name]) =>
                    (id + " " + name)
                      .toLowerCase()
                      .includes(search.toLowerCase()),
                  )
                  .map(([id, name]) => (
                    <label
                      key={id}
                      className="flex cursor-pointer items-center gap-3 rounded px-2 py-1 hover:bg-muted"
                    >
                      <input
                        type="checkbox"
                        checked={selection.ids.has(id)}
                        onChange={(e) => {
                          const next = new Set(selection.ids);
                          if (e.target.checked) next.add(id);
                          else next.delete(id);
                          setSelection({ ...selection, ids: next });
                        }}
                      />
                      <span className="min-w-0 break-all text-sm">
                        {name}
                        {name !== id && (
                          <small className="ml-2 text-muted-foreground">
                            {id}
                          </small>
                        )}
                      </span>
                    </label>
                  ))}
              </div>
              {scope === "platform" && (
                <label className={labelClass}>
                  {t("modelServices.plan")}
                  <select
                    className={selectClass}
                    value={selection.plan}
                    onChange={(e) =>
                      setSelection({ ...selection, plan: e.target.value })
                    }
                  >
                    <option value="">{t("modelServices.noGrant")}</option>
                    {plans.data?.plans
                      .filter((p) => p.enabled && !p.archived_at)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.display_name}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <Button type="button" onClick={() => void run(applySelection)}>
                {t("modelServices.apply", { count: selection.ids.size })}
              </Button>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("modelServices.empty")}
            </p>
          )}
        </fieldset>
      )}
      {working && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("modelServices.working")}
        </p>
      )}
      {(error || resource.error) && (
        <p role="alert" className="break-words text-sm text-destructive">
          {error || resource.error?.message}
        </p>
      )}
    </section>
  );
}
