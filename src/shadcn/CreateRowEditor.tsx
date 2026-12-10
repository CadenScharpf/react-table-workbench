import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '../ui/button.js'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog.js'
import { decodeProblem, type Scalar, type TableDefinition, type TableProblem } from '../contracts/index.js'
import { EditorField } from './EditorField.js'
import { ScalarInput, inputScalar } from './ScalarInput.js'
import type { RowFieldEditor } from './RemoteRowEditor.js'

export interface CreateRowInput {
  readonly version: number
  readonly raw: Readonly<Record<string, string>>
  readonly invalid: Readonly<Record<string, string>>
  readonly problem?: TableProblem
  readonly error?: string
  readonly requiresReview?: boolean
}

const emptyInput: CreateRowInput = Object.freeze({ version: 0, raw: Object.freeze({}), invalid: Object.freeze({}) })

export function CreateRowEditor({ definition, fieldEditors = {}, onCreate, onClose, disabled = false, presentation = 'dialog', control }: {
  definition: TableDefinition; fieldEditors?: Readonly<Record<string, RowFieldEditor>>
  onCreate: (values: Readonly<Record<string, Scalar>>) => Promise<unknown>; onClose: () => void; disabled?: boolean
  presentation?: 'dialog' | 'panel'
  control?: { input: CreateRowInput; update: (change: (current: CreateRowInput) => CreateRowInput) => void }
}) {
  const id = useId(), writing = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const [local, setLocal] = useState(emptyInput)
  const [pending, setPending] = useState(false)
  const { raw, invalid, problem, error, requiresReview } = control?.input ?? local
  const update = control?.update ?? setLocal
  const fields = definition.columns.filter(column => !fieldEditors[column.id]?.excluded)
  const text = (column: TableDefinition['columns'][number]) => raw[column.id] ?? (column.kind === 'boolean' && !column.nullable ? 'false' : '')
  const close = () => { if (!writing.current) onClose() }
  const submit = async () => {
    if (writing.current || disabled || !definition.permissions.create || requiresReview) return
    const errors: Record<string, string> = {}, values: Record<string, Scalar> = {}
    for (const column of fields.filter(column => column.editable && !fieldEditors[column.id]?.readOnly)) {
      try {
        if (!column.nullable && !text(column).trim()) throw new Error()
        values[column.id] = inputScalar(text(column), column)
      } catch { errors[column.id] = `Enter a valid ${column.title} value.` }
    }
    update(input => ({ ...input, invalid: errors, problem: undefined, error: undefined }))
    if (Object.keys(errors).length) return
    writing.current = true; setPending(true)
    try { await onCreate(values); if (mounted.current) onClose() }
    catch (error) {
      if (!mounted.current && !control) return
      let problem: TableProblem | undefined
      try { if (error && typeof error === 'object' && 'problem' in error) problem = decodeProblem(error.problem) }
      catch { /* An unstructured failure uses the safe message below. */ }
      update(input => ({ ...input, problem, error: 'The row could not be saved. Check the table before retrying an unconfirmed request.' }))
    } finally { writing.current = false; if (mounted.current) setPending(false) }
  }
  const form = <form className="space-y-3" onSubmit={event => { event.preventDefault(); void submit() }}>
      {fields.map(column => <EditorField key={column.id} id={id + '-' + column.id} label={column.title}
        errors={[...(problem?.fieldErrors?.[column.id] ?? []), ...(invalid[column.id] ? [invalid[column.id]] : [])]}>
        {accessibility => !column.editable || fieldEditors[column.id]?.readOnly ? <p {...accessibility}>Generated or read only</p> :
          <ScalarInput {...accessibility} column={column} editor={fieldEditors[column.id]} value={text(column)} disabled={disabled || pending}
            allowIncomplete={presentation === 'panel'} data-row-panel-field={column.id}
            onChange={value => update(input => ({ version: input.version + 1, requiresReview: input.requiresReview, raw: { ...input.raw, [column.id]: value },
              invalid: Object.fromEntries(Object.entries(input.invalid).filter(([id]) => id !== column.id)) }))} />}
      </EditorField>)}
      {(problem?.message || error) && <p role="alert">{problem?.message ?? error}</p>}
      {requiresReview && <Button type="button" variant="outline" onClick={() => update(input => ({ ...input, requiresReview: false, error: undefined }))}>Review current fields</Button>}
      <div className="flex flex-wrap gap-2"><Button type="submit" disabled={disabled || pending || !definition.permissions.create || requiresReview}>Save row</Button>
        <Button type="button" variant="outline" disabled={pending} onClick={close}>{presentation === 'panel' ? 'Back' : 'Cancel'}</Button>
        {presentation === 'panel' && !!Object.keys(raw).length && <Button type="button" variant="outline" disabled={pending}
          onClick={() => update(input => ({ ...emptyInput, version: input.version + 1 }))}>Discard changes</Button>}</div>
    </form>
  if (presentation === 'panel') return form
  return <Dialog open onOpenChange={open => { if (!open) close() }}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
    <DialogHeader><DialogTitle>Add row</DialogTitle><DialogDescription>Enter the fields before saving this row.</DialogDescription></DialogHeader>
    {form}
  </DialogContent></Dialog>
}
