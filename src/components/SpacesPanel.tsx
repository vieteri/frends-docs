"use client";

import { Squares2X2Icon } from "@heroicons/react/24/outline";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useT } from "@/i18n/I18nProvider";
import { useErrorMessage } from "@/lib/useErrorMessage";
import {
  Button,
  EmptyState,
  Field,
  Input,
  Page,
  PageHeader,
  Section,
  SkeletonRows,
  TaskBox,
  rowListClass,
} from "./ui";

/** Mirrors MAX_SPACE_NAME in convex/spaces.ts; server modules are not imported into client code. */
const MAX_NAME = 60;

type SpaceList = FunctionReturnType<typeof api.spaces.list>;
type SpaceItem = SpaceList["spaces"][number];


/** Spaces management: create, switch, rename and delete. Reads `api.spaces.list`; the header switcher links here. */
export function SpacesPanel() {
  const t = useT("spaces");
  const data = useQuery(api.spaces.list, {});
  return (
    <Page>
      <PageHeader title={t("title")} description={t("description")} />
      {data === undefined ? (
        <SkeletonRows rows={3} />
      ) : data.state !== "ready" ? (
        <TaskBox tone="quiet" padded={false}>
          <EmptyState
            icon={<Squares2X2Icon />}
            title={t("notReadyTitle")}
            body={t("notReadyBody")}
          />
        </TaskBox>
      ) : (
        <div className="space-y-8">
          <CreateSpace />
          <SpaceRows spaces={data.spaces} current={data.current} />
        </div>
      )}
    </Page>
  );
}

/** One framed input: the name of the space to create. Creating a space also switches to it. */
function CreateSpace() {
  const t = useT("spaces");
  const errorMessage = useErrorMessage();
  const create = useMutation(api.spaces.create);
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      await create({ name: trimmed });
      setName("");
      nameRef.current?.focus(); // the button disables once the name is empty, so keep focus here
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <TaskBox as="form" onSubmit={submit} title={t("createTitle")}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <Field
          label={t("nameLabel")}
          hint={t("nameHint")}
          error={error ?? undefined}
          className="min-w-0 flex-1"
        >
          {({ id, describedBy, invalid }) => (
            <Input
              ref={nameRef}
              id={id}
              name="name"
              value={name}
              maxLength={MAX_NAME}
              placeholder={t("namePlaceholder")}
              autoComplete="off"
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
            />
          )}
        </Field>
        <Button
          type="submit"
          variant="primary"
          loading={busy}
          disabled={!trimmed}
          className="sm:mt-6"
        >
          {busy ? t("creating") : t("create")}
        </Button>
      </div>
    </TaskBox>
  );
}

/** The spaces as hairline rows. The working space is the stored choice, else Default. */
function SpaceRows({
  spaces,
  current,
}: {
  spaces: SpaceItem[];
  current: Id<"spaces"> | null;
}) {
  const t = useT("spaces");
  const effectiveCurrent =
    current ?? spaces.find((s) => s.isDefault)?._id ?? spaces[0]?._id ?? null;
  return (
    <Section title={t("listTitle")}>
      {spaces.length === 0 ? (
        <p className="text-base text-ink-2">{t("noSpaces")}</p>
      ) : (
        <ul className={rowListClass}>
          {spaces.map((space) => (
            <SpaceRow
              key={space._id}
              space={space}
              isCurrent={space._id === effectiveCurrent}
            />
          ))}
        </ul>
      )}
    </Section>
  );
}

type RowAction = "switch" | "rename" | "remove";

/** One space. Rename edits in place (Escape cancels). Refusals from the server are shown in this row. */
function SpaceRow({
  space,
  isCurrent,
}: {
  space: SpaceItem;
  isCurrent: boolean;
}) {
  const t = useT("spaces");
  const errorMessage = useErrorMessage();
  const switchTo = useMutation(api.spaces.setCurrent);
  const rename = useMutation(api.spaces.rename);
  const remove = useMutation(api.spaces.remove);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(space.name);
  const [pending, setPending] = useState<RowAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const renameRef = useRef<HTMLButtonElement>(null);
  // Set when rename closes, so focus goes back to the Rename button once it is rendered again.
  const returnFocus = useRef(false);
  const name = space.name;

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      renameRef.current?.focus();
    }
  }, [editing]);

  const startEdit = () => {
    setDraft(name);
    setError(null);
    setEditing(true);
  };

  const stopEdit = () => {
    setError(null);
    returnFocus.current = true;
    setEditing(false);
  };

  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const next = draft.trim();
    if (!next || pending) return;
    if (next === name) {
      stopEdit();
      return;
    }
    setPending("rename");
    setError(null);
    try {
      await rename({ spaceId: space._id, name: next });
      stopEdit();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(null);
    }
  };

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      stopEdit();
    }
  };

  const switchSpace = async () => {
    setPending("switch");
    setError(null);
    try {
      await switchTo({ spaceId: space._id });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(null);
    }
  };

  const removeSpace = async () => {
    if (!window.confirm(t("confirmDelete", { name }))) return;
    setPending("remove");
    setError(null);
    try {
      await remove({ spaceId: space._id });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(null);
    }
  };

  if (editing) {
    return (
      <li className="py-3 sm:py-4">
        <form onSubmit={save} className="flex flex-wrap items-center gap-2">
          <Input
            ref={inputRef}
            value={draft}
            maxLength={MAX_NAME}
            readOnly={pending !== null}
            aria-label={t("renameInputLabel", { name })}
            aria-invalid={error ? true : undefined}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onInputKeyDown}
            className="min-w-0 flex-1 basis-56"
          />
          <div className="flex items-center gap-2">
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              loading={pending === "rename"}
              disabled={!draft.trim()}
            >
              {pending === "rename" ? t("saving") : t("save")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={pending !== null}
              onClick={stopEdit}
            >
              {t("cancel")}
            </Button>
          </div>
          {error && (
            <p role="alert" className="basis-full text-sm text-err">
              {error}
            </p>
          )}
        </form>
      </li>
    );
  }

  return (
    <li className="py-3 sm:py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-56">
          <p className="break-words font-medium text-ink hyphens-auto">
            {name}
          </p>
          {(isCurrent || (space.isDefault && space.name !== t("defaultTag"))) && (
            <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-ink-3">
              {isCurrent && <span>{t("current")}</span>}
              {space.isDefault && space.name !== t("defaultTag") && <span>{t("defaultTag")}</span>}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isCurrent && (
            <Button
              variant="secondary"
              size="sm"
              loading={pending === "switch"}
              disabled={pending !== null}
              onClick={switchSpace}
              aria-label={t("switchLabel", { name })}
            >
              {pending === "switch" ? t("switching") : t("switch")}
            </Button>
          )}
          <Button
            ref={renameRef}
            variant="ghost"
            size="sm"
            disabled={pending !== null}
            onClick={startEdit}
            aria-label={t("renameLabel", { name })}
          >
            {t("rename")}
          </Button>
          {!space.isDefault && (
            <Button
              variant="danger"
              size="sm"
              loading={pending === "remove"}
              disabled={pending !== null}
              onClick={removeSpace}
              aria-label={t("removeLabel", { name })}
            >
              {pending === "remove" ? t("removing") : t("remove")}
            </Button>
          )}
        </div>
        {error && (
          <p role="alert" className="basis-full text-sm text-err">
            {error}
          </p>
        )}
      </div>
    </li>
  );
}
