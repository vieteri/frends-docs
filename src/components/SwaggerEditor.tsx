/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

/**
 * Spec docs and the spec editor.
 * `SpecDocs` (endpoint rows, components, servers) is the one reading view: the APIs page shows it
 * for the selected spec, and the editor shows it as the live preview of the text being edited.
 * `SwaggerEditor` is the edit mode: JSON/YAML text on the left, the preview on the right.
 */
import { useId, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { CheckCircleIcon, ChevronRightIcon, SparklesIcon } from "@heroicons/react/24/outline";
import YAML from "js-yaml";
import { Button, Disclosure, Notice, Segmented, TaskBox, Textarea, cx } from "@/components/ui";
import { showError, showSuccess } from "@/components/Toast";
import { useT } from "@/i18n/I18nProvider";
import { useErrorMessage } from "@/lib/useErrorMessage";
import type { ExtractedEndpoint } from "@/types/index";
import { CodeBlock, CopyButton, MediaBody, SchemaView, resolveNestedRefs, resolveRef, toJson } from "./ResponseSchemaValidator";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

/** A saved spec with its JSON text already parsed (the page does this once per load). */
export interface SpecView {
  id: Id<"specs">;
  specName: string;
  specVersion?: string | undefined;
  fullSpec: Record<string, unknown>;
}

interface SwaggerEditorProps {
  spec: SpecView;
  onClose: () => void;
}

/** An endpoint as the docs show it. */
export type DocEndpoint = ExtractedEndpoint & { deprecated?: boolean | undefined };

/**
 * Optional slot for extra per-endpoint content (the APIs page shows the endpoint's Frends process).
 * `summary` is one compact line under the path, visible while the card is collapsed; `detail` is the
 * first section of the expanded card.
 */
export type RenderEndpointProcess = (endpoint: DocEndpoint) => { summary: ReactNode; detail: ReactNode };

/** Text from a spec field; anything that isn't a string or number shows as nothing (YAML can read anything). */
const txt = (value: unknown): string =>
  typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : "";

/** Every operation in `paths`, with parameter and response `$ref`s resolved. */
export function extractEndpoints(spec: any): DocEndpoint[] {
  const endpoints: DocEndpoint[] = [];

  if (spec.paths) {
    Object.entries(spec.paths).forEach(([path, pathItem]: [string, any]) => {
      if (!pathItem || typeof pathItem !== "object") return;
      Object.entries(pathItem).forEach(([method, operation]: [string, any]) => {
        if (["get", "post", "put", "delete", "patch", "head", "options"].includes(method.toLowerCase())) {
          if (!operation || typeof operation !== "object") return;

          // Resolve parameters
          let parameters = Array.isArray(operation.parameters) ? operation.parameters : [];
          parameters = parameters
            .map((param: any) => {
              if (param?.$ref) {
                return resolveRef(param.$ref, spec) || param;
              }
              return param;
            })
            .filter((param: any) => param && typeof param === "object");

          // Resolve response schemas
          const responses: Record<string, any> = {};
          Object.entries(operation.responses || {}).forEach(([statusCode, response]: [string, any]) => {
            let resolvedResponse = response;
            if (response?.$ref) {
              resolvedResponse = resolveRef(response.$ref, spec) || response;
            }
            responses[statusCode] = resolvedResponse && typeof resolvedResponse === "object" ? resolvedResponse : {};
          });

          endpoints.push({
            path,
            method: method.toUpperCase(),
            summary: operation.summary,
            description: operation.description,
            parameters,
            requestBody: operation.requestBody,
            responses,
            tags: operation.tags,
            deprecated: operation.deprecated === true,
          });
        }
      });
    });
  }

  return endpoints;
}

/** GET flow, POST ok, PUT/PATCH gateway, DELETE err: text on a soft fill, never a saturated pill. */
const METHOD_TONE: Record<string, string> = {
  GET: "bg-flow-soft text-flow",
  POST: "bg-ok-soft text-ok",
  PUT: "bg-gateway-soft text-ink",
  PATCH: "bg-gateway-soft text-ink",
  DELETE: "bg-err-soft text-err",
};

/** Fixed-width so paths line up down the list. */
function MethodLabel({ method }: { method: string }) {
  return (
    <span
      className={cx(
        "inline-flex w-16 shrink-0 items-center justify-center rounded-[6px] py-0.5 font-mono text-xs font-semibold",
        METHOD_TONE[method] ?? "bg-panel text-ink-2",
      )}
    >
      {method}
    </span>
  );
}

/** 2xx ok, 3xx flow, 4xx gateway, 5xx err; anything else (default, 1xx) stays neutral. */
function statusTone(code: string): string {
  switch (code.trim()[0]) {
    case "2":
      return "bg-ok-soft text-ok";
    case "3":
      return "bg-flow-soft text-flow";
    case "4":
      return "bg-gateway-soft text-ink";
    case "5":
      return "bg-err-soft text-err";
    default:
      return "bg-panel text-ink-2";
  }
}

function StatusCodeLabel({ code }: { code: string }) {
  return (
    <span
      className={cx(
        "inline-flex min-w-12 shrink-0 items-center justify-center rounded-[6px] px-2 py-0.5 font-mono text-xs font-semibold",
        statusTone(code),
      )}
    >
      {code}
    </span>
  );
}

function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode | undefined }) {
  return (
    <h3 className="mb-2 flex items-baseline gap-2 text-sm font-semibold text-ink">
      {children}
      {aside && <span className="text-xs font-normal text-ink-2">{aside}</span>}
    </h3>
  );
}

function ParametersTable({ parameters }: { parameters: any[] }) {
  const t = useT("apis");
  return (
    <section>
      <SectionTitle>{t("parametersTitle")}</SectionTitle>
      {/* Phones: one block per parameter instead of a sideways-scrolling table. */}
      <ul className="divide-y divide-hairline border-y border-hairline sm:hidden">
        {parameters.map((param, i) => (
          <li key={i} className="py-2.5">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="break-all font-mono text-sm font-semibold text-ink">{txt(param.name)}</span>
              <span className="font-mono text-xs text-ink-3">{txt(param.in)}</span>
              <span className="font-mono text-xs text-ink-3">{txt(param.schema?.type) || "string"}</span>
              {param.required && <span className="text-xs font-medium text-ink">{t("requiredTag")}</span>}
            </div>
            {txt(param.description) && <p className="mt-0.5 text-sm text-ink-2">{txt(param.description)}</p>}
            {param.schema?.example !== undefined && (
              <p className="mt-0.5 text-xs text-ink-3">
                {t("exampleLabel")}: <code className="font-mono">{JSON.stringify(param.schema.example)}</code>
              </p>
            )}
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full min-w-[34rem] text-left text-sm">
          <thead>
            <tr className="border-b border-hairline text-ink-2">
              <th className="py-2 pr-4 font-medium">{t("colName")}</th>
              <th className="py-2 pr-4 font-medium">{t("colIn")}</th>
              <th className="py-2 pr-4 font-medium">{t("colType")}</th>
              <th className="py-2 pr-4 font-medium">{t("colRequired")}</th>
              <th className="py-2 font-medium">{t("colDescription")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {parameters.map((param, i) => (
              <tr key={i}>
                <td className="py-2 pr-4 align-top font-mono font-semibold text-ink">{txt(param.name)}</td>
                <td className="py-2 pr-4 align-top font-mono text-xs leading-5 text-ink-2">{txt(param.in)}</td>
                <td className="py-2 pr-4 align-top font-mono text-xs leading-5 text-ink-2">{txt(param.schema?.type) || "string"}</td>
                <td className="py-2 pr-4 align-top text-ink">
                  {param.required ? <span className="font-medium">{t("requiredTag")}</span> : <span className="text-ink-3">–</span>}
                </td>
                <td className="py-2 align-top text-ink-2">
                  {txt(param.description)}
                  {param.schema?.example !== undefined && (
                    <span className="block text-xs text-ink-3">
                      {t("exampleLabel")}: <code className="font-mono">{JSON.stringify(param.schema.example)}</code>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ResponseRow({ code, response, spec, defaultOpen }: { code: string; response: any; spec: any; defaultOpen: boolean }) {
  const t = useT("apis");
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  const headers: Array<[string, any]> =
    response.headers && typeof response.headers === "object" ? Object.entries(response.headers) : [];

  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 py-2.5 text-left transition-colors hover:bg-panel/60"
      >
        <StatusCodeLabel code={code} />
        <span className="min-w-0 flex-1 text-sm text-ink">{txt(response.description)}</span>
        <ChevronRightIcon className={cx("h-4 w-4 shrink-0 text-ink-3 transition-transform", open && "rotate-90")} aria-hidden />
      </button>
      {open && (
        <div id={panelId} className="space-y-4 pb-4 pt-1">
          <MediaBody content={response.content} spec={spec} />
          {headers.length > 0 && (
            <div>
              <SectionTitle>{t("headersTitle")}</SectionTitle>
              <ul className="divide-y divide-hairline border-y border-hairline sm:hidden">
                {headers.map(([headerName, header]) => (
                  <li key={headerName} className="py-2.5">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="break-all font-mono text-sm font-semibold text-ink">{headerName}</span>
                      <span className="font-mono text-xs text-ink-3">{txt(header?.schema?.type) || "string"}</span>
                    </div>
                    {txt(header?.description) && <p className="mt-0.5 text-sm text-ink-2">{txt(header?.description)}</p>}
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto sm:block">
                <table className="w-full min-w-[26rem] text-left text-sm">
                  <thead>
                    <tr className="border-b border-hairline text-ink-2">
                      <th className="py-2 pr-4 font-medium">{t("colName")}</th>
                      <th className="py-2 pr-4 font-medium">{t("colType")}</th>
                      <th className="py-2 font-medium">{t("colDescription")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {headers.map(([headerName, header]) => (
                      <tr key={headerName}>
                        <td className="py-2 pr-4 align-top font-mono font-semibold text-ink">{headerName}</td>
                        <td className="py-2 pr-4 align-top font-mono text-xs leading-5 text-ink-2">{txt(header?.schema?.type) || "string"}</td>
                        <td className="py-2 align-top text-ink-2">{txt(header?.description)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function EndpointRow({
  endpoint,
  spec,
  renderEndpointProcess,
}: {
  endpoint: DocEndpoint;
  spec: any;
  renderEndpointProcess?: RenderEndpointProcess | undefined;
}) {
  const t = useT("apis");
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const process = renderEndpointProcess?.(endpoint);
  const parameters = endpoint.parameters ?? [];
  const requestBody =
    endpoint.requestBody && typeof endpoint.requestBody === "object"
      ? endpoint.requestBody.$ref
        ? (resolveRef(endpoint.requestBody.$ref, spec) ?? endpoint.requestBody)
        : endpoint.requestBody
      : null;
  const responses = Object.entries(endpoint.responses);
  const tags = Array.isArray(endpoint.tags) ? endpoint.tags.map(txt).filter(Boolean) : [];

  return (
    <li>
      <div className="transition-colors hover:bg-panel/60">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((o) => !o)}
          className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-4 py-3 text-left sm:px-5"
        >
          <MethodLabel method={endpoint.method} />
          <span className={cx("min-w-0 break-all font-mono text-sm text-ink", endpoint.deprecated && "line-through decoration-ink-3")}>
            {endpoint.path}
          </span>
          <ChevronRightIcon className={cx("h-4 w-4 shrink-0 text-ink-3 transition-transform", open && "rotate-90")} aria-hidden />
          {txt(endpoint.summary) && <span className="col-start-2 min-w-0 text-sm text-ink-2">{txt(endpoint.summary)}</span>}
        </button>
        {/* Under the button, not in it: the process name is a link, and a link can't sit inside a button. */}
        {process?.summary && <div className="-mt-1.5 pb-3 pl-[5.75rem] pr-4 sm:pl-24 sm:pr-5">{process.summary}</div>}
      </div>

      {open && (
        <div id={panelId} className="space-y-6 border-t border-hairline px-4 py-5 sm:px-5">
          {process?.detail && <div className="border-b border-hairline pb-6">{process.detail}</div>}

          {endpoint.deprecated && (
            <Notice tone="warning" title={t("deprecatedTitle")}>
              {t("deprecatedBody")}
            </Notice>
          )}

          {(txt(endpoint.description) || tags.length > 0) && (
            <div className="space-y-2">
              {txt(endpoint.description) && <p className="max-w-prose whitespace-pre-line text-sm text-ink-2">{txt(endpoint.description)}</p>}
              {tags.length > 0 && (
                <ul className="flex flex-wrap gap-1.5">
                  {tags.map((tag, i) => (
                    <li key={i} className="rounded-[6px] border border-hairline bg-surface px-2 py-0.5 text-xs text-ink-2">
                      {tag}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {parameters.length > 0 && <ParametersTable parameters={parameters} />}

          {requestBody && Object.keys(requestBody).length > 0 && (
            <section>
              <SectionTitle aside={requestBody.required ? t("requiredTag") : undefined}>{t("requestBodyTitle")}</SectionTitle>
              {txt(requestBody.description) && <p className="mb-2 text-sm text-ink-2">{txt(requestBody.description)}</p>}
              <MediaBody
                content={requestBody.content}
                spec={spec}
                fallback={<CodeBlock code={toJson(requestBody)} label="JSON" />}
              />
            </section>
          )}

          {responses.length > 0 && (
            <section>
              <SectionTitle>{t("responsesTitle")}</SectionTitle>
              <ul className="divide-y divide-hairline border-y border-hairline">
                {responses.map(([code, response], i) => (
                  <ResponseRow key={code} code={code} response={response} spec={spec} defaultOpen={i === 0} />
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </li>
  );
}

/** The endpoints of a spec as expandable rows; each row keeps its own open state. */
export function EndpointList({
  endpoints,
  spec,
  renderEndpointProcess,
}: {
  endpoints: DocEndpoint[];
  spec: any;
  renderEndpointProcess?: RenderEndpointProcess | undefined;
}) {
  return (
    <ul className="divide-y divide-hairline">
      {endpoints.map((endpoint) => (
        <EndpointRow
          key={`${endpoint.method} ${endpoint.path}`}
          endpoint={endpoint}
          spec={spec}
          renderEndpointProcess={renderEndpointProcess}
        />
      ))}
    </ul>
  );
}

const COMPONENT_GROUPS = ["schemas", "parameters", "responses"] as const;

/** Component groups that have at least one entry. */
function componentGroups(spec: any) {
  return COMPONENT_GROUPS.flatMap((key) => {
    const group = spec?.components?.[key];
    const entries = group && typeof group === "object" ? Object.entries(group as Record<string, any>) : [];
    return entries.length > 0 ? [{ key, entries }] : [];
  });
}

function ComponentRow({ kind, name, value, spec }: { kind: (typeof COMPONENT_GROUPS)[number]; name: string; value: any; spec: any }) {
  const t = useT("apis");
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const resolved = kind === "schemas" ? resolveNestedRefs(value, spec) : value;
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-panel/60 sm:px-5"
      >
        <span className="min-w-0 flex-1">
          <span className="block break-all font-mono text-sm font-semibold text-ink">{name}</span>
          {txt(value?.description) && <span className="block text-sm text-ink-2">{txt(value.description)}</span>}
        </span>
        <ChevronRightIcon className={cx("h-4 w-4 shrink-0 text-ink-3 transition-transform", open && "rotate-90")} aria-hidden />
      </button>
      {open && (
        <div id={panelId} className="space-y-3 px-4 pb-4 sm:px-5">
          {kind === "schemas" ? (
            <>
              <div className="flex justify-end">
                <CopyButton text={toJson(resolved)} label={t("copySchema")} />
              </div>
              <SchemaView schema={value} fullSpec={spec} />
            </>
          ) : (
            <CodeBlock code={toJson(value)} label="JSON" />
          )}
        </div>
      )}
    </li>
  );
}

/** Component schemas, parameters and responses in their own view, not under an endpoint. */
function ComponentsView({ spec }: { spec: any }) {
  const t = useT("apis");
  const titles = { schemas: t("schemasTitle"), parameters: t("parametersTitle"), responses: t("responsesTitle") };
  return (
    <div>
      {componentGroups(spec).map(({ key, entries }) => (
        <section key={key} aria-label={titles[key]}>
          <h3 className="flex items-baseline gap-2 border-b border-hairline bg-panel/50 px-4 py-2 text-sm font-semibold text-ink sm:px-5">
            {titles[key]}
            <span className="text-xs font-normal text-ink-2">{entries.length}</span>
          </h3>
          <ul className="divide-y divide-hairline border-b border-hairline last:border-b-0">
            {entries.map(([name, value]) => (
              <ComponentRow key={name} kind={key} name={name} value={value} spec={spec} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Description and servers (and, in the editor preview, the live title and version). */
function SpecInfo({ spec, identity }: { spec: any; identity: boolean }) {
  const t = useT("apis");
  const description = txt(spec.info?.description);
  const servers: any[] = Array.isArray(spec.servers) ? spec.servers.filter((s: any) => s && txt(s.url)) : [];
  if (!identity && !description && servers.length === 0) return null;
  // Round 16: on the reading view the API's description and servers wait behind "About this API".
  if (!identity) {
    return (
      <div className="border-b border-hairline px-4 py-2.5 sm:px-5">
        <Disclosure summary={t("aboutApi")}>
          <div className="space-y-3 pb-2">
            {description && <p className="max-h-48 max-w-prose overflow-y-auto whitespace-pre-line text-sm text-ink-2">{description}</p>}
            {servers.length > 0 && (
              <div>
                <SectionTitle>{t("serversTitle")}</SectionTitle>
                <ul className="space-y-1">
                  {servers.map((server, i) => (
                    <li key={i} className="text-sm">
                      <span className="break-all font-mono text-ink">{txt(server.url)}</span>
                      {txt(server.description) && <span className="block text-ink-2">{txt(server.description)}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Disclosure>
      </div>
    );
  }
  return (
    <div className="space-y-3 border-b border-hairline px-4 py-4 sm:px-5">
      {identity && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
          <dt className="text-ink-2">{t("infoTitle")}</dt>
          <dd className="min-w-0 break-words font-semibold text-ink">{txt(spec.info?.title) || "–"}</dd>
          <dt className="text-ink-2">{t("infoVersion")}</dt>
          <dd className="font-mono text-ink">{txt(spec.info?.version) || "–"}</dd>
        </dl>
      )}
      {description && <p className="max-h-48 max-w-prose overflow-y-auto whitespace-pre-line text-sm text-ink-2">{description}</p>}
      {servers.length > 0 && (
        <div>
          <SectionTitle>{t("serversTitle")}</SectionTitle>
          <ul className="space-y-1">
            {servers.map((server, i) => (
              <li key={i} className="text-sm">
                <span className="break-all font-mono text-ink">{txt(server.url)}</span>
                {txt(server.description) && <span className="block text-ink-2">{txt(server.description)}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * The reading view of one spec: info, a switch between endpoints and components, then the list.
 * Draws no box of its own; the caller wraps it in the page's one TaskBox.
 */
export function SpecDocs({
  spec,
  endpoints,
  identity = false,
  renderEndpointProcess,
}: {
  spec: any;
  endpoints: DocEndpoint[];
  identity?: boolean;
  renderEndpointProcess?: RenderEndpointProcess | undefined;
}) {
  const t = useT("apis");
  const [view, setView] = useState<"endpoints" | "components">("endpoints");
  const hasComponents = componentGroups(spec).length > 0;
  const current = hasComponents ? view : "endpoints";
  const endpointsLabel = t("viewEndpoints", { count: endpoints.length });

  return (
    <div>
      <SpecInfo spec={spec} identity={identity} />
      <div className="flex min-h-12 items-center border-b border-hairline px-4 py-2 sm:px-5">
        {hasComponents ? (
          <Segmented
            size="sm"
            label={t("viewLabel")}
            value={current}
            onChange={setView}
            options={[
              { value: "endpoints", label: endpointsLabel },
              { value: "components", label: t("viewComponents") },
            ]}
          />
        ) : (
          <h3 className="text-sm font-semibold text-ink">{endpointsLabel}</h3>
        )}
      </div>
      {current === "endpoints" ? (
        endpoints.length > 0 ? (
          <EndpointList endpoints={endpoints} spec={spec} renderEndpointProcess={renderEndpointProcess} />
        ) : (
          <p className="px-4 py-8 text-center text-sm text-ink-3">{t("noEndpoints")}</p>
        )
      ) : (
        <ComponentsView spec={spec} />
      )}
    </div>
  );
}

/**
 * Edit mode: the spec text on the left, a live preview on the right, Save/Cancel under the text.
 * Renders in place of the spec list so the edited spec can't change underneath it.
 */
export default function SwaggerEditor({ spec, onClose }: SwaggerEditorProps) {
  const t = useT("apis");
  const tc = useT("common");
  const errorMessage = useErrorMessage();
  const [content, setContent] = useState(JSON.stringify(spec.fullSpec, null, 2));
  const [isLoading, setIsLoading] = useState(false);
  const [preview, setPreview] = useState<any>(spec.fullSpec);
  const updateSpec = useMutation(api.specs.update);
  const [parseError, setParseError] = useState<string | null>(null);
  const [dividerX, setDividerX] = useState(50);
  const containerRef = useRef<HTMLDivElement>(null);
  const editorId = useId();

  const parseContent = (text: string) => {
    try {
      let parsed: any;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = YAML.load(text);
      }

      if (!parsed || typeof parsed !== "object") {
        throw new Error(t("errInvalidSpec"));
      }

      if (!parsed.paths) {
        throw new Error(t("errNoPaths"));
      }

      setPreview(parsed);
      setParseError(null);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : t("errInvalidFormat");
      setParseError(message);
      return false;
    }
  };

  const handleContentChange = (text: string) => {
    setContent(text);
    parseContent(text);
  };

  const handleMouseDown = (e: ReactMouseEvent) => {
    e.preventDefault();
    const handleMouseMove = (ev: MouseEvent) => {
      if (containerRef.current) {
        const container = containerRef.current;
        const newX = ((ev.clientX - container.getBoundingClientRect().left) / container.clientWidth) * 100;
        setDividerX(Math.max(30, Math.min(70, newX)));
      }
    };

    const handleMouseUp = () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  };

  const handleDividerKey = (e: ReactKeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setDividerX((x) => Math.max(30, Math.min(70, x + (e.key === "ArrowRight" ? 5 : -5))));
  };

  const handleAutoFormat = () => {
    try {
      let parsed: any;
      try {
        parsed = JSON.parse(content);
      } catch {
        parsed = YAML.load(content);
      }
      const formatted = JSON.stringify(parsed, null, 2);
      setContent(formatted);
      parseContent(formatted);
      showSuccess(t("formatted"));
    } catch {
      showError(t("formatFailed"));
    }
  };

  const handleSave = async () => {
    if (!parseContent(content)) {
      showError(t("saveInvalid"));
      return;
    }

    try {
      setIsLoading(true);

      // YAML can read `title: 123` or `version: 1.0` as numbers; the stored fields are strings
      await updateSpec({
        id: spec.id,
        specName: String(preview.info?.title || "Untitled API"),
        specVersion: String(preview.info?.version || "1.0.0"),
        fullSpec: JSON.stringify(preview),
      });

      showSuccess(t("saved"));
      onClose();
    } catch (error) {
      showError(errorMessage(error));
    } finally {
      setIsLoading(false);
    }
  };

  const endpoints = extractEndpoints(preview);
  const hasChanges = JSON.stringify(spec.fullSpec) !== JSON.stringify(preview);
  const isValid = parseError === null;

  return (
    <div className="space-y-4">
      <div className="min-w-0">
        <h2 className="break-words text-xl font-semibold text-ink">{t("editTitle", { name: spec.specName })}</h2>
        <p className="mt-0.5 text-sm text-ink-2">{t("editMeta", { version: spec.specVersion || "1.0.0" })}</p>
      </div>

      <div ref={containerRef} className="flex flex-col gap-4 lg:h-[calc(100dvh-20rem)] lg:min-h-[34rem] lg:flex-row lg:gap-0">
        {/* Editor */}
        <TaskBox
          as="section"
          title={t("editorPaneTitle")}
          style={{ "--split": `${dividerX}%` } as CSSProperties}
          actions={
            <Button size="sm" variant="secondary" onClick={handleAutoFormat} title={t("formatHint")} icon={<SparklesIcon className="h-4 w-4" />}>
              {t("format")}
            </Button>
          }
          padded={false}
          className="flex flex-col lg:w-[var(--split)] lg:shrink-0"
          bodyClassName="flex min-h-0 flex-1 flex-col"
        >
          <label htmlFor={editorId} className="sr-only">
            {t("editorLabel")}
          </label>
          <Textarea
            id={editorId}
            value={content}
            onChange={(e) => handleContentChange(e.target.value)}
            placeholder={t("editorPlaceholder")}
            spellCheck={false}
            aria-invalid={!isValid || undefined}
            className="min-h-[24rem] flex-1 !resize-none rounded-none border-0 bg-transparent px-4 py-3 font-mono text-sm leading-6 focus:ring-inset lg:min-h-0"
          />

          {parseError ? (
            <div className="border-t border-hairline p-3">
              <Notice tone="error" title={t("parseErrorTitle")}>
                <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words font-mono text-xs">{parseError}</pre>
              </Notice>
            </div>
          ) : (
            <p className="flex items-center gap-2 border-t border-hairline px-4 py-2.5 text-sm text-ink-2">
              <CheckCircleIcon className="h-4 w-4 shrink-0 text-ok" aria-hidden />
              {t("validSyntax")}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-hairline px-4 py-3">
            <Button variant="secondary" onClick={onClose} disabled={isLoading}>
              {tc("cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={() => void handleSave()}
              loading={isLoading}
              disabled={!hasChanges || !isValid}
              title={!hasChanges ? t("noChanges") : !isValid ? t("saveInvalid") : undefined}
            >
              {isLoading ? tc("saving") : hasChanges ? t("saveChanges") : t("noChanges")}
            </Button>
          </div>
        </TaskBox>

        {/* Divider (drag or arrow keys; the panes stack below lg) */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("resizeLabel")}
          aria-valuenow={Math.round(dividerX)}
          aria-valuemin={30}
          aria-valuemax={70}
          tabIndex={0}
          onMouseDown={handleMouseDown}
          onKeyDown={handleDividerKey}
          className="group hidden w-4 shrink-0 cursor-col-resize justify-center lg:flex"
        >
          <span className="my-3 w-0.5 rounded-full bg-hairline transition-colors group-hover:bg-flow group-focus-visible:bg-flow" />
        </div>

        {/* Preview */}
        <TaskBox
          as="section"
          title={t("previewTitle")}
          actions={
            <span className="inline-flex h-8 items-center text-sm text-ink-2">
              {endpoints.length === 1 ? t("endpointOne") : t("endpointMany", { count: endpoints.length })}
            </span>
          }
          tone="quiet"
          padded={false}
          className="flex flex-col lg:min-w-0 lg:flex-1"
          bodyClassName="min-h-0 flex-1 overflow-y-auto"
        >
          <SpecDocs spec={preview} endpoints={endpoints} identity />
        </TaskBox>
      </div>
    </div>
  );
}
