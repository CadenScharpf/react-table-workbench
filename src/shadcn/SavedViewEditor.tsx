import { TemplateEditor, type TemplateEditorProps } from "./TemplateEditor.js";

export type SavedViewEditorProps<
  TView,
  TCreated = unknown,
> = TemplateEditorProps<TView, TCreated> & {
  onMakeSharedDefault?: () => Promise<unknown>;
  /** Set the default only after creation, using the host's captured defaults revision. */
  onMakeCreatedSharedDefault?: (created: TCreated) => Promise<unknown>;
};

/** Key by saved-view identity. Storage, permission and default revisions belong to the host. */
export function SavedViewEditor<TView, TCreated = unknown>({
  onMakeSharedDefault,
  onMakeCreatedSharedDefault,
  ...props
}: SavedViewEditorProps<TView, TCreated>) {
  const defaultActions =
    props.mode === "edit" &&
    props.record.scope === "shared" &&
    onMakeSharedDefault
      ? [{ label: "Make shared view default", run: onMakeSharedDefault }]
      : [];
  return (
    <TemplateEditor
      {...props}
      kind="saved view"
      defaultActions={defaultActions}
      createSharedDefault={onMakeCreatedSharedDefault}
    />
  );
}
