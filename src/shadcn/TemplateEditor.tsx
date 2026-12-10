import { useId, useRef, useState, type ReactNode } from "react";
import { Button } from "../ui/button.js";
import { Input } from "../ui/input.js";
import { Checkbox } from "../ui/checkbox.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog.js";

/** Scope is presentation-neutral; a host translates its physical store's scope values. */
export type TemplateScope = "personal" | "shared";
export type TemplateCreate<TDefinition> = {
  name: string;
  scope: TemplateScope;
  definition: TDefinition;
};
export type TemplateRecord<TDefinition> = TemplateCreate<TDefinition> & {
  revision: string | null;
};
type DefinitionEditor<TDefinition> = (props: {
  definition: TDefinition;
  onChange: (definition: TDefinition) => void;
  disabled: boolean;
}) => ReactNode;

export type TemplateEditorProps<TDefinition, TCreated = unknown> = {
  onClose: () => void;
  renderDefinition?: DefinitionEditor<TDefinition>;
  notices?: readonly string[];
  /** Returning false keeps an invalid definition editable without starting a write. */
  canSave?: (definition: TDefinition) => boolean;
} & (
  | {
      mode: "create";
      initialDefinition: TDefinition;
      initialName?: string;
      canShare: boolean;
      onCreate: (request: TemplateCreate<TDefinition>) => Promise<TCreated>;
    }
  | {
      mode: "edit";
      record: TemplateRecord<TDefinition>;
      onUpdate?: (
        request: Pick<TemplateCreate<TDefinition>, "name" | "definition">,
        revision: string,
      ) => Promise<unknown>;
      onDelete?: (revision: string) => Promise<unknown>;
      onCopy: (
        request: TemplateCreate<TDefinition> & { scope: "personal" },
      ) => Promise<unknown>;
    }
);

/** Private shared form. The two public editors expose only their own default commands. */
export function TemplateEditor<TDefinition, TCreated = unknown>(
  props: TemplateEditorProps<TDefinition, TCreated> & {
    kind: "saved view" | "export template";
    defaultActions?: readonly { label: string; run: () => Promise<unknown> }[];
    createSharedDefault?: (created: TCreated) => Promise<unknown>;
  },
) {
  const creating = props.mode === "create";
  const initial =
    props.mode === "edit"
      ? props.record
      : {
          name: props.initialName ?? "",
          scope: "personal" as const,
          revision: null,
          definition: props.initialDefinition,
        };
  // Refetches may report a changed document but must never rebase an open draft or its precondition.
  const [captured] = useState(initial);
  const [definition, setDefinition] = useState(captured.definition);
  const [name, setName] = useState(captured.name);
  const [scope, setScope] = useState<TemplateScope>(captured.scope);
  const [copyName, setCopyName] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [makeSharedDefault, setMakeSharedDefault] = useState(false);
  // Once creation is confirmed, retries must only finish the default command.
  const [finishCreation, setFinishCreation] = useState<
    (() => Promise<unknown>) | null
  >(null);
  const writing = useRef(false);
  const id = useId();
  const changedElsewhere =
    props.mode === "edit" && captured.revision !== props.record.revision;
  const editable =
    creating || (props.mode === "edit" && Boolean(props.onUpdate));
  const valid = props.canSave?.(definition) ?? true;
  const kind = props.kind;
  const title = `${creating ? "Save" : "Edit"} ${kind}`;
  const label = kind === "saved view" ? "Saved view" : "Export template";
  const fieldsDisabled = !editable || pending || Boolean(finishCreation);
  const defaultFailure = `The ${kind} was saved, but could not be made the shared default. Retry or close this editor to review the current default.`;
  const close = () => {
    if (!writing.current) props.onClose();
  };
  const run = async (
    action: () => Promise<unknown>,
    failure: string | (() => string),
    dismiss: boolean,
  ) => {
    if (writing.current) return;
    writing.current = true;
    setPending(true);
    setError(undefined);
    try {
      await action();
      if (dismiss) props.onClose();
    } catch {
      setError(typeof failure === "function" ? failure() : failure);
    } finally {
      writing.current = false;
      setPending(false);
    }
  };
  const save = () => {
    if (finishCreation) return run(finishCreation, defaultFailure, true);
    if (!name.trim() || !valid || changedElsewhere) return;
    if (props.mode === "create") {
      if (scope === "shared" && !props.canShare) return;
      const createSharedDefault =
        scope === "shared" && makeSharedDefault
          ? props.createSharedDefault
          : undefined;
      let created = false;
      return run(
        async () => {
          const result = await props.onCreate({
            name: name.trim(),
            scope,
            definition,
          });
          if (createSharedDefault) {
            created = true;
            const finish = () => createSharedDefault(result);
            setFinishCreation(() => finish);
            await finish();
          }
        },
        () =>
          created
            ? defaultFailure
            : `The ${kind} could not be saved. Your draft remains here.`,
        true,
      );
    }
    const update = props.onUpdate;
    if (update && captured.revision)
      return run(
        () => update({ name: name.trim(), definition }, captured.revision!),
        `The ${kind} could not be updated. Your draft is retained; reload before retrying a conflict.`,
        true,
      );
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        aria-label={title}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-xl sm:max-w-6xl"
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {kind === "saved view"
              ? "Save columns, filters and sorting as a reusable saved view."
              : "Save reusable export choices. Review rows and delivery when running an export."}
          </DialogDescription>
        </DialogHeader>
        <section
          aria-label={`${label} editor`}
          className="space-y-3"
          aria-busy={pending}
        >
          {!creating && (
            <p>
              {scope === "shared" ? "Shared" : "Personal"} {kind}
            </p>
          )}
          {props.notices?.map((notice) => (
            <p role="status" key={notice}>
              {notice}
            </p>
          ))}
          <label htmlFor={id + "-name"}>{label} name</label>
          <Input
            id={id + "-name"}
            value={name}
            disabled={fieldsDisabled}
            maxLength={200}
            onChange={(event) => setName(event.target.value)}
          />
          {props.mode === "create" && (
            <fieldset className="flex gap-3" disabled={fieldsDisabled}>
              <legend>Scope</legend>
              <label>
                <input
                  type="radio"
                  name={id + "-scope"}
                  checked={scope === "personal"}
                  onChange={() => {
                    setScope("personal");
                    setMakeSharedDefault(false);
                  }}
                />
                Personal scope
              </label>
              {props.canShare && (
                <label>
                  <input
                    type="radio"
                    name={id + "-scope"}
                    checked={scope === "shared"}
                    onChange={() => setScope("shared")}
                  />
                  Shared scope
                </label>
              )}
            </fieldset>
          )}
          {props.mode === "create" &&
            props.canShare &&
            scope === "shared" &&
            props.createSharedDefault && (
              <label
                htmlFor={id + "-default"}
                className="flex items-center gap-2"
              >
                <Checkbox
                  id={id + "-default"}
                  checked={makeSharedDefault}
                  disabled={fieldsDisabled}
                  onCheckedChange={(value) =>
                    setMakeSharedDefault(value === true)
                  }
                />
                Make shared view default
              </label>
            )}
          {props.renderDefinition?.({
            definition,
            onChange: setDefinition,
            disabled: fieldsDisabled,
          })}
          {error && <p role="alert">{error}</p>}
          {changedElsewhere && (
            <p role="alert">
              This {kind} changed elsewhere. Your draft remains here; copy it or
              reopen the editor.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {editable && (
              <Button
                type="button"
                disabled={
                  pending ||
                  !name.trim() ||
                  !valid ||
                  changedElsewhere ||
                  (!creating && !captured.revision)
                }
                onClick={() => void save()}
              >
                {finishCreation
                  ? "Retry shared default"
                  : `${creating ? "Save" : "Update"} ${kind}`}
              </Button>
            )}
            {props.mode === "edit" && props.onDelete && (
              <Button
                type="button"
                variant="destructive"
                disabled={pending || changedElsewhere || !captured.revision}
                onClick={() => {
                  if (props.onDelete && captured.revision && !changedElsewhere)
                    void run(
                      () => props.onDelete!(captured.revision!),
                      `The ${kind} could not be deleted. Reload before retrying.`,
                      true,
                    );
                }}
              >
                Delete {kind}
              </Button>
            )}
            {props.defaultActions?.map((action) => (
              <Button
                key={action.label}
                type="button"
                variant="outline"
                disabled={pending || changedElsewhere}
                onClick={() =>
                  void run(
                    action.run,
                    `The ${kind} default changed. Reload before retrying.`,
                    false,
                  )
                }
              >
                {action.label}
              </Button>
            ))}
            {props.mode === "edit" && (
              <>
                <Input
                  aria-label="Personal copy name"
                  className="max-w-40"
                  value={copyName}
                  maxLength={200}
                  disabled={pending}
                  onChange={(event) => setCopyName(event.target.value)}
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending || !copyName.trim() || !valid}
                  onClick={() => {
                    if (copyName.trim() && valid)
                      void run(
                        () =>
                          props.onCopy({
                            name: copyName.trim(),
                            scope: "personal",
                            definition,
                          }),
                        `The personal ${kind} copy could not be saved. Your draft is retained.`,
                        true,
                      );
                  }}
                >
                  Copy as personal
                </Button>
              </>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={close}
            >
              {creating && !finishCreation ? "Cancel" : "Close editor"}
            </Button>
          </div>
        </section>
      </DialogContent>
    </Dialog>
  );
}
