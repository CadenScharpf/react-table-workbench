import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { type Scalar, type TableProblem } from '../contracts/index.js'
import type { RemoteRowEdit, RowReview, RowWriteResult } from '../remote/rowEditTypes.js'
import type { RowFieldDraft } from '../remote/rowPanelState.js'
import type { TableDefinition } from '../contracts/index.js'
import { Button } from '../ui/button.js'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog.js'
import { EditorField } from './EditorField.js'
import { inputScalar, ScalarInput } from './ScalarInput.js'

export interface RowFieldEditor { readonly type?: string; readonly readOnly?: boolean; readonly excluded?: boolean; readonly options?: readonly string[] | null }

/** Accepted records and retained scalar drafts belong to the controller. */
export function RemoteRowEditor({ edit, definition, fieldEditors = {}, active, onClose, presentation = 'dialog', onCommit }: {
  edit: RemoteRowEdit
  definition: TableDefinition; fieldEditors?: Readonly<Record<string, RowFieldEditor>>
  active: boolean; onClose: () => void
  presentation?: 'dialog' | 'panel'
  onCommit?: (result: Extract<RowWriteResult, { kind: 'accepted' }>) => void
}) {
  const id = useId()
  const snapshot = useSyncExternalStore(edit.subscribe, edit.getSnapshot, edit.getSnapshot)
  const { current: row, draft, form } = snapshot
  const mounted = useRef<RemoteRowEdit | null>(null)
  useLayoutEffect(() => { mounted.current = edit; return () => { mounted.current = null } }, [edit])
  const [busy, setBusy] = useState(false)
  const [transientProblem, setTransientProblem] = useState<TableProblem | undefined>()
  const [error, setError] = useState<string | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [review, setReview] = useState<{ evidence: RowReview; fields?: Readonly<Record<string, RowFieldDraft>> }>()
  const [owner, setOwner] = useState({ edit, retired: snapshot.phase === 'retired' })
  const retired = snapshot.phase === 'retired'
  if (owner.edit !== edit || owner.retired !== retired) {
    setOwner({ edit, retired })
    if (owner.edit !== edit || retired) {
      setReview(undefined); setTransientProblem(undefined)
      setError(null); setBusy(false); setConfirmingDelete(false)
    }
  }
  if (!row) return null
  const problem = form ? form.problem : transientProblem
  const reviewed = review?.fields === form?.fields ? review?.evidence : undefined
  const invalid = !!form?.removedFields.length || Object.values(form?.fields ?? {}).some(field => field.errors.length || field.needsReconciliation)
  const change = (columnId: string, text: string) => {
    const column = definition.columns.find(column => column.id === columnId)!
    let parsed: Scalar | undefined, errors: readonly string[] = []
    try { parsed = inputScalar(text, column) }
    catch { errors = [`Enter a valid ${column.title} value.`] }
    const result = edit.changeField(columnId, { raw: text, parsed, intent: parsed?.kind === 'null' ? 'clear' : 'set',
      touched: true, dirty: true, errors })
    setTransientProblem(undefined); setReview(undefined)
    setError(result.kind === 'accepted' ? null : 'This row is unavailable.')
  }
  const submit = async (remove = false) => {
    if (busy || !remove && (invalid || form?.requiresReview && !reviewed)) return
    setBusy(true); setError(null)
    try {
      const options = reviewed ? { reviewed } : undefined
      const result = await (remove ? edit.remove(options) : edit.save(options))
      if (result.kind === 'accepted') onCommit?.(result)
      if (mounted.current !== edit) return
      if (result.kind === 'accepted') onClose()
      else if (result.kind === 'rejected') {
        setReview(undefined)
        edit.setProblem(result.problem)
        setTransientProblem(result.problem)
        setError(result.problem ? null : 'The row change could not be saved. Your draft remains here.')
      }
    } finally { if (mounted.current === edit) setBusy(false) }
  }
  const reviewCurrent = async () => {
    setBusy(true)
    try {
      const result = await edit.review()
      if (mounted.current === edit && result.kind === 'accepted') setReview({ evidence: result.value, fields: edit.getSnapshot().form?.fields })
    }
    finally { if (mounted.current === edit) setBusy(false) }
  }
  const fields = definition.columns.filter(field => !fieldEditors[field.id]?.excluded)
  const content = <>
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); if (active) void submit() }}>
        {fields.map(field => {
          const column = field
          const editor = fieldEditors[field.id]
          const value = draft?.[field.id] ?? row.values[field.id]
          const entry = form?.fields[field.id]
          const text = entry?.raw ?? (!value || value.kind === 'null' ? '' : String(value.value))
          const readOnly = !definition.permissions.update || !row.permittedActions.update || !column.editable || editor?.readOnly
          const current = reviewed?.row.values[field.id] ?? row.values[field.id]
          return <div key={field.id}><EditorField id={`${id}-${field.id}`} label={field.title}
            errors={[...(problem?.fieldErrors?.[field.id] ?? []), ...(entry?.errors ?? [])]}>{accessibility => readOnly ? <p {...accessibility}>{text || '—'} (read only)</p> :
              <ScalarInput {...accessibility} column={column} editor={editor} value={text} disabled={busy || !active}
                data-row-panel-field={field.id} allowIncomplete={presentation === 'panel'}
                onChange={value => change(field.id, value)} />}</EditorField>
            {entry?.needsReconciliation && <Button type="button" variant="link" onClick={() => { edit.discardField(field.id); setReview(undefined) }}>Discard change to {field.title}</Button>}
            {reviewed && draft?.[field.id] && <p className="text-sm text-muted-foreground">Current {field.title}: {!current || current.kind === 'null' ? '—' : String(current.value)}</p>}</div>
        })}
        {(problem || error) && <p role="alert">{problem?.status === 412 ? `The row changed. ${problem.message}` : problem?.message ?? error}</p>}
        {!!form?.removedFields.length && <div>
          <p role="alert">An edited field is no longer available. Discard its edit to review the remaining changes.</p>
          <Button type="button" variant="outline" onClick={() => {
            for (const id of form.removedFields) edit.discardField(id)
            setReview(undefined)
          }}>Discard unavailable edits</Button>
        </div>}
        {reviewed && <p role="status">Latest row loaded. Compare these values with your retained edits before retrying.</p>}
        {(problem?.status === 412 || form?.requiresReview) && <Button type="button" variant="outline" disabled={busy || invalid || !active}
          onClick={() => void reviewCurrent()}>{form?.requiresReview ? 'Review changes' : 'Reload row for review'}</Button>}
        <div className="flex flex-wrap gap-2">
          {definition.permissions.update && row.permittedActions.update && <Button type="submit" disabled={busy || !active || invalid || !Object.keys(draft ?? {}).length || form?.requiresReview && !reviewed}>{reviewed ? 'Retry with reviewed row' : 'Save row'}</Button>}
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{presentation === 'panel' ? 'Back' : 'Cancel'}</Button>
          {form && <Button type="button" variant="outline" disabled={busy || !active} onClick={() => { edit.discard(); setError(null); setTransientProblem(undefined); setReview(undefined) }}>{presentation === 'panel' ? 'Discard changes' : 'Discard edits'}</Button>}
        </div>
      </form>
      {presentation === 'dialog' && definition.permissions.delete && row.permittedActions.delete && <div className="flex flex-wrap gap-2">{confirmingDelete ? <Button variant="destructive" disabled={busy}
        onClick={() => void submit(true)}>Confirm delete</Button> : <Button variant="destructive" disabled={busy} onClick={() => setConfirmingDelete(true)}>Delete row</Button>}</div>}
  </>
  if (presentation === 'panel') return content
  return <Dialog open={active} onOpenChange={open => { if (!open && !busy) onClose() }}>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader><DialogTitle>Edit row</DialogTitle><DialogDescription>Review the fields before saving this row.</DialogDescription></DialogHeader>
      {content}
    </DialogContent>
  </Dialog>
}
