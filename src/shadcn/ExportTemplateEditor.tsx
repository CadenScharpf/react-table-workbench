import { TemplateEditor, type TemplateEditorProps } from './TemplateEditor.js'

export type ExportTemplateEditorProps<TExport> = TemplateEditorProps<TExport> & {
  onMakePersonalDefault?: () => Promise<unknown>
  onMakeSharedDefault?: () => Promise<unknown>
}

/** Export definitions and defaults are independent of working state and saved views. */
export function ExportTemplateEditor<TExport>({ onMakePersonalDefault, onMakeSharedDefault, ...props }: ExportTemplateEditorProps<TExport>) {
  const defaultActions = []
  if (props.mode === 'edit' && onMakePersonalDefault)
    defaultActions.push({ label: 'Make personal export default', run: onMakePersonalDefault })
  if (props.mode === 'edit' && props.record.scope === 'shared' && onMakeSharedDefault)
    defaultActions.push({ label: 'Make shared export default', run: onMakeSharedDefault })
  return <TemplateEditor {...props} kind="export template" defaultActions={defaultActions} />
}
