/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

/**
 * The reading pieces of the API docs: schema helpers, a code block with Copy, the schema
 * property list, and the Example / Schema / Raw viewer for a request or response body.
 * SwaggerEditor.tsx composes these into endpoint docs; the default export is the Raw view.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CheckIcon, ClipboardDocumentIcon } from "@heroicons/react/24/outline";
import { Button, Segmented, Select, cx } from "@/components/ui";
import { showError } from "@/components/Toast";
import { useT } from "@/i18n/I18nProvider";

/** Resolves a local `#/...` reference inside the spec; null when it can't. */
export function resolveRef(ref: string, spec: any): any {
  if (!ref || !ref.startsWith("#/")) return null;
  const parts = ref.slice(2).split("/");
  let current = spec;
  for (const part of parts) {
    current = current?.[part];
  }
  return current;
}

/** Inlines every `$ref` under a schema (properties, array items). */
export function resolveNestedRefs(schema: any, spec: any): any {
  if (!schema || typeof schema !== "object") return schema;

  if (schema.$ref && typeof schema.$ref === "string") {
    const resolved = resolveRef(schema.$ref, spec);
    return resolved ? resolveNestedRefs(resolved, spec) : schema;
  }

  if (Array.isArray(schema)) {
    return schema.map((item) => resolveNestedRefs(item, spec));
  }

  if (schema.type === "object" && schema.properties && typeof schema.properties === "object") {
    const resolved = { ...schema };
    resolved.properties = Object.entries(schema.properties as Record<string, unknown>).reduce(
      (acc, [key, value]) => ({
        ...acc,
        [key]: resolveNestedRefs(value, spec),
      }),
      {},
    );
    return resolved;
  }

  if (schema.items) {
    return {
      ...schema,
      items: resolveNestedRefs(schema.items, spec),
    };
  }

  return schema;
}

/** A sample value built from a schema (enum first value, minimum/default for numbers). */
export function generateExampleFromSchema(schema: any, spec: any): any {
  if (!schema || typeof schema !== "object") return null;

  if (schema.$ref) {
    const resolved = resolveRef(schema.$ref, spec);
    return resolved ? generateExampleFromSchema(resolved, spec) : null;
  }

  if (schema.type === "array") {
    const itemExample = generateExampleFromSchema(schema.items || {}, spec);
    return itemExample ? [itemExample] : [];
  }

  if (schema.type === "object") {
    const example: Record<string, any> = {};
    if (schema.properties) {
      Object.entries(schema.properties).forEach(([key, propSchema]: [string, any]) => {
        if ((propSchema as any).type !== "array") {
          example[key] = generateExampleFromSchema(propSchema, spec);
        }
      });
    }
    return example;
  }

  if (schema.type === "string") {
    if (schema.enum) return schema.enum[0];
    if (schema.format === "date") return "2025-12-22";
    return "string";
  }

  if (schema.type === "number") {
    return schema.default ?? (schema.minimum ?? 0);
  }

  if (schema.type === "integer") {
    return schema.default ?? (schema.minimum ?? 0);
  }

  if (schema.type === "boolean") {
    return true;
  }

  return null;
}

/** Pretty JSON text for code blocks. */
export function toJson(value: unknown): string {
  return JSON.stringify(value, null, 2) ?? "";
}

export function CopyButton({ text, label }: { text: string; label?: string | undefined }) {
  const t = useT("apis");
  const tc = useT("common");
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      showError(t("copyFailed"));
    }
  };

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => void copy()}
        icon={copied ? <CheckIcon className="h-4 w-4 text-ok" /> : <ClipboardDocumentIcon className="h-4 w-4" />}
      >
        {copied ? tc("copied") : (label ?? tc("copy"))}
      </Button>
      <span role="status" className="sr-only">
        {copied ? tc("copied") : ""}
      </span>
    </>
  );
}

/** Code or JSON on the panel colour, with a Copy button. Scrolls sideways instead of wrapping. */
export function CodeBlock({
  code,
  label,
  copyLabel,
  className,
}: {
  code: string;
  label?: string | undefined;
  copyLabel?: string | undefined;
  className?: string | undefined;
}) {
  return (
    <div className={cx("overflow-hidden rounded-control border border-hairline bg-panel", className)}>
      <div className="flex items-center justify-between gap-2 border-b border-hairline py-1 pl-3 pr-1">
        <span className="min-w-0 truncate font-mono text-xs text-ink-3">{label}</span>
        <CopyButton text={code} label={copyLabel} />
      </div>
      <pre tabIndex={0} className="max-h-96 overflow-auto p-3 font-mono text-xs leading-5 text-ink">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function EnumPills({ values }: { values: unknown[] }) {
  return (
    <ul className="mt-1.5 flex flex-wrap gap-1.5">
      {values.map((value, i) => (
        <li key={i} className="rounded-[6px] border border-hairline bg-surface px-2 py-0.5 font-mono text-xs text-ink-2">
          {String(value)}
        </li>
      ))}
    </ul>
  );
}

function typeLabel(schema: any): string {
  if (!schema || typeof schema !== "object") return "";
  const type = Array.isArray(schema.type) ? schema.type.join(" | ") : schema.type;
  const base = type === "array" ? `array<${schema.items?.type ?? "any"}>` : (type ?? (schema.enum ? "enum" : ""));
  return schema.format ? `${base} (${schema.format})`.trim() : base;
}

/** The object a property drills into: its own properties, or those of its array items. */
function nestedObject(prop: any): any {
  if (prop?.type === "object" && prop.properties) return prop;
  if (prop?.type === "array" && prop.items?.type === "object" && prop.items.properties) return prop.items;
  return null;
}

function PropertyRows({ schema, depth = 0 }: { schema: any; depth?: number }) {
  const t = useT("apis");
  const required: unknown[] = Array.isArray(schema.required) ? schema.required : [];
  return (
    <ul className={cx("divide-y divide-hairline", depth > 0 && "ml-3 mt-2 border-l border-hairline pl-3")}>
      {Object.entries(schema.properties as Record<string, any>).map(([name, prop]) => {
        const nested = depth < 5 ? nestedObject(prop) : null;
        return (
          <li key={name} className="py-2.5 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="font-mono text-sm font-semibold text-ink">{name}</span>
              <span className="font-mono text-xs text-ink-3">{typeLabel(prop)}</span>
              {required.includes(name) && <span className="text-xs font-medium text-ink">{t("requiredTag")}</span>}
            </div>
            {prop?.description && <p className="mt-0.5 text-sm text-ink-2">{prop.description}</p>}
            {Array.isArray(prop?.enum) && <EnumPills values={prop.enum} />}
            {nested && <PropertyRows schema={nested} depth={depth + 1} />}
          </li>
        );
      })}
    </ul>
  );
}

/** A schema as a property list (type, required, description, enum values); JSON for anything else. */
export function SchemaView({ schema, fullSpec }: { schema: any; fullSpec: any }) {
  const t = useT("apis");
  const resolved = resolveNestedRefs(schema, fullSpec);
  // Arrays drill down to their items.
  const isArray = resolved?.type === "array" && resolved.items;
  const display = isArray ? resolved.items : resolved;

  return (
    <div className="space-y-2">
      {isArray && <p className="text-sm text-ink-2">{t("arrayOf", { type: display?.type || "items" })}</p>}
      {display?.type === "object" && display.properties ? (
        <PropertyRows schema={display} />
      ) : Array.isArray(display?.enum) ? (
        <div>
          <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-ink-2">
            <span className="font-mono text-xs text-ink-3">{display.type || "string"}</span>
            {t("enumValues")}
          </p>
          <EnumPills values={display.enum} />
        </div>
      ) : (
        <CodeBlock code={toJson(resolved)} label="JSON" />
      )}
    </div>
  );
}

type BodyTab = "example" | "schema" | "raw";

/**
 * A request or response body: media type picker plus Example / Schema / Raw views.
 * Shows `fallback` (or a quiet note) when the chosen media type has no schema.
 */
export function MediaBody({
  content,
  spec,
  fallback,
}: {
  content: Record<string, any> | undefined;
  spec: any;
  fallback?: ReactNode | undefined;
}) {
  const t = useT("apis");
  const types = content ? Object.keys(content) : [];
  const [picked, setPicked] = useState<string | null>(null);
  const [tab, setTab] = useState<BodyTab>("example");
  const type = picked !== null && types.includes(picked) ? picked : types[0];
  const schema = type !== undefined ? content?.[type]?.schema : undefined;

  if (!schema) return <>{fallback ?? <p className="text-sm text-ink-3">{t("noBodySchema")}</p>}</>;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented<BodyTab>
          size="sm"
          label={t("bodyView")}
          value={tab}
          onChange={setTab}
          options={[
            { value: "example", label: t("tabExample") },
            { value: "schema", label: t("tabSchema") },
            { value: "raw", label: t("tabRaw") },
          ]}
        />
        {types.length > 1 && (
          <Select
            aria-label={t("mediaType")}
            value={type}
            onChange={(e) => setPicked(e.target.value)}
            className="h-8 w-auto max-w-full py-0 font-mono text-xs"
          >
            {types.map((ct) => (
              <option key={ct} value={ct}>
                {ct}
              </option>
            ))}
          </Select>
        )}
      </div>
      {tab === "example" && <CodeBlock code={toJson(generateExampleFromSchema(schema, spec))} label={type} />}
      {tab === "schema" && <SchemaView schema={schema} fullSpec={spec} />}
      {tab === "raw" && <ResponseSchemaValidator schema={schema} fullSpec={spec} />}
    </div>
  );
}

interface ResponseSchemaValidatorProps {
  schema: Record<string, unknown>;
  fullSpec: Record<string, unknown>;
}

/** The raw JSON of a schema with every `$ref` inlined, with a Copy button. */
export default function ResponseSchemaValidator({ schema, fullSpec }: ResponseSchemaValidatorProps) {
  return <CodeBlock code={toJson(resolveNestedRefs(schema, fullSpec))} label="JSON" />;
}
