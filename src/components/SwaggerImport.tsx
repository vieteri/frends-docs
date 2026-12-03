/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import { useMutation } from "convex/react";
import { ArrowUpTrayIcon, XMarkIcon } from "@heroicons/react/24/outline";
import YAML from "js-yaml";
import { Button, Field, FlowSteps, Notice, TaskBox, Textarea, cx } from "@/components/ui";
import { showSuccess } from "@/components/Toast";
import { useT } from "@/i18n/I18nProvider";
import { useErrorMessage } from "@/lib/useErrorMessage";
import { api } from "../../convex/_generated/api";

interface SwaggerImportProps {
  onClose: () => void;
}

/** A problem with the pasted spec itself; the key picks the localized message. */
class SpecError extends Error {
  constructor(readonly key: "errInvalidSpec" | "errNoPaths") {
    super(key);
  }
}

const parseSwaggerSpec = (text: string) => {
  let spec: any;

  // Try to parse as JSON first
  try {
    spec = JSON.parse(text);
  } catch {
    // If JSON fails, try YAML
    spec = YAML.load(text);
  }

  if (!spec || typeof spec !== "object") {
    throw new SpecError("errInvalidSpec");
  }

  // Validate basic OpenAPI structure
  if (!spec.paths && !spec.apis) {
    throw new SpecError("errNoPaths");
  }

  return spec;
};

/**
 * Import as an inline task above the spec list: file or paste in, one record saved.
 * `raw` messages come from the YAML parser or the server and keep their line breaks.
 */
export default function SwaggerImport({ onClose }: SwaggerImportProps) {
  const t = useT("apis");
  const tc = useT("common");
  const errorMessage = useErrorMessage();
  const [isLoading, setIsLoading] = useState(false);
  const [content, setContent] = useState("");
  const [error, setError] = useState<{ message: string; raw: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pasteRef = useRef<HTMLTextAreaElement>(null);
  const createSpec = useMutation(api.specs.create);

  useEffect(() => {
    pasteRef.current?.focus();
  }, []);

  const handleImport = async () => {
    if (!content.trim()) {
      setError({ message: t("importEmpty"), raw: false });
      return;
    }

    try {
      setIsLoading(true);
      setError(null);

      // Parse the spec
      const spec = parseSwaggerSpec(content);

      // YAML can read `title: 123` or `version: 1.0` as numbers; the stored fields are strings
      const specName = String(spec.info?.title || "Untitled API");
      const specVersion = String(spec.info?.version || "1.0.0");

      // Save the entire spec as JSON text; the list updates itself
      await createSpec({ specName, specVersion, fullSpec: JSON.stringify(spec) });

      showSuccess(t("importDone", { name: specName }));
      onClose();
    } catch (err) {
      setError(err instanceof SpecError ? { message: t(err.key), raw: false } : { message: errorMessage(err), raw: true });
    } finally {
      setIsLoading(false);
    }
  };

  const readFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      setContent(text);
      setError(null);
      showSuccess(t("fileLoaded"));
    };
    reader.onerror = () => {
      setError({ message: t("fileReadFailed"), raw: false });
    };
    reader.readAsText(file);
  };

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    readFile(file);
    // Let the same file be picked again.
    e.target.value = "";
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) readFile(file);
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void handleImport();
  };

  return (
    <TaskBox
      as="form"
      onSubmit={onSubmit}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !isLoading) onClose();
      }}
      active
      title={t("importTitle")}
      icon={<ArrowUpTrayIcon />}
      actions={
        <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={isLoading} aria-label={tc("close")}>
          <XMarkIcon className="h-5 w-5" />
        </Button>
      }
      className="mb-6"
    >
      <div className="space-y-5">
        <p className="max-w-prose text-sm text-ink-2">{t("importIntro")}</p>

        {/* File upload */}
        <div>
          <p className="field-label">{t("uploadLabel")}</p>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={cx(
              "flex flex-wrap items-center gap-3 rounded-control border-stroke border-dashed px-4 py-3 transition-colors",
              dragging ? "border-flow bg-flow-soft" : "border-line/40 bg-panel/50",
            )}
          >
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={<ArrowUpTrayIcon className="h-4 w-4" />}
              onClick={() => fileInputRef.current?.click()}
              disabled={isLoading}
            >
              {t("uploadAction")}
            </Button>
            <span className="text-sm text-ink-3">{t("uploadHint")}</span>
          </div>
          <input ref={fileInputRef} type="file" accept=".json,.yaml,.yml" onChange={handleFileUpload} className="hidden" tabIndex={-1} />
        </div>

        {/* Paste */}
        <Field label={t("pasteLabel")} hint={t("pasteHint")}>
          {({ id, describedBy }) => (
            <Textarea
              ref={pasteRef}
              id={id}
              aria-describedby={describedBy}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={`openapi: 3.0.0
info:
  title: My API
  version: 1.0.0
paths:
  /api/items:
    get:
      summary: Get all items
      responses:
        '200':
          description: Success`}
              rows={12}
              spellCheck={false}
              className="font-mono text-sm"
            />
          )}
        </Field>

        {error && (
          <Notice tone="error" title={t("importFailed")}>
            {error.raw ? (
              <pre className="whitespace-pre-wrap break-words font-mono text-xs">{error.message}</pre>
            ) : (
              error.message
            )}
          </Notice>
        )}

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
          <div className="min-w-0 overflow-x-auto">
            {isLoading && (
              <FlowSteps
                running
                label={t("importFlowLabel")}
                steps={[
                  { id: "parse", label: t("stepParse"), state: "done" },
                  { id: "save", label: t("stepSave"), state: "active" },
                ]}
              />
            )}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={onClose} disabled={isLoading}>
              {tc("cancel")}
            </Button>
            <Button type="submit" variant="primary" loading={isLoading} disabled={content.trim() === ""}>
              {isLoading ? t("importing") : t("importSubmit")}
            </Button>
          </div>
        </div>
      </div>
    </TaskBox>
  );
}
