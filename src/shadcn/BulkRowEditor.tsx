import { useId, useSyncExternalStore } from 'react'
import { Button } from '../ui/button.js'
import type { ColumnDefinition, Scalar, TableDefinition } from '../contracts/index.js'
import type { BulkField, BulkSnapshot, RemoteBulkOperation } from '../remote/RemoteBulkOperation.js'
import type { RowFieldDraft } from '../remote/rowPanelState.js'
import { formatRemoteValue } from '../remote/formatRemoteValue.js'
import { EditorField } from './EditorField.js'
import type { RowFieldEditor } from './RemoteRowEditor.js'
import { inputScalar, ScalarInput } from './ScalarInput.js'

const display = (value: Scalar) => value.kind === 'null' ? 'Empty' : value.kind === 'text' && value.value === '' ? 'Empty text' : formatRemoteValue(value)

function draft(column: ColumnDefinition, raw: string, intent: RowFieldDraft['intent']): RowFieldDraft {
  let parsed: Scalar | undefined
  let errors: string[] = []
  if (intent === 'set') {
    try { parsed = inputScalar(raw, column, false) }
    catch { errors = [`Enter a valid ${column.title} value.`] }
  }
  return { raw, parsed, intent, errors, touched: intent !== 'keep', dirty: intent !== 'keep' }
}

function Field({ column, summary, edit, field, disabled, errors, onChange }: {
  column: ColumnDefinition; summary: BulkField; edit?: RowFieldEditor; field?: RowFieldDraft; disabled: boolean
  errors: readonly string[]; onChange: (value: RowFieldDraft) => void
}) {
  const id = useId()
  const original = summary.state === 'common' && summary.value.kind !== 'null' ? String(summary.value.value) : ''
  const raw = field?.raw ?? original
  const checked = !!field
  return <fieldset className="space-y-2 rounded-md border p-3" disabled={disabled}>
    <legend className="px-1 font-medium">{column.title}</legend>
    <p className="text-sm text-muted-foreground">{summary.state === 'mixed' ? 'Mixed values' : `Common value: ${display(summary.value)}`}</p>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={checked}
      aria-label={`Change ${column.title}`} onChange={event => onChange(draft(column, raw, event.target.checked ? 'set' : 'keep'))} />
      Change</label>
    {checked && summary.canClear && <label className="flex items-center gap-2 text-sm"><input type="checkbox"
      aria-label={`Clear ${column.title}`} checked={field.intent === 'clear'}
      onChange={event => onChange(draft(column, raw, event.target.checked ? 'clear' : 'set'))} />Clear value</label>}
    <EditorField id={`${id}-new-value`} label={`New ${column.title}`} errors={[...errors, ...(field?.errors ?? [])]}>{accessibility =>
      <ScalarInput {...accessibility} column={column} editor={edit} value={raw} disabled={disabled || !checked || field.intent === 'clear'}
        explicitValue data-row-panel-field={column.id} allowIncomplete onChange={value => onChange(draft(column, value, 'set'))} />
    }</EditorField>
  </fieldset>
}

export function BulkPreparationRecovery({ operation, state, canPrepare }: { operation: RemoteBulkOperation; state: BulkSnapshot; canPrepare: boolean }) {
  if (state.phase === 'preparing') return <p role="status">Reading selected records…</p>
  if (state.phase === 'submitting' || state.phase === 'checking') return <p role="status">Confirming the operation outcome…</p>
  if (state.phase === 'uncertain') return <div className="space-y-3">
    <p role="status">{state.message}</p>
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => void operation.reconcile()}>Check outcome</Button>
      <Button variant="outline" onClick={() => void operation.reconcile('cancel')}>Cancel pending operation</Button>
    </div>
  </div>
  if (state.phase !== 'changed') return null
  return <div className="space-y-3">
    <p role="alert">{state.message}</p>
    {state.action && <Button disabled={!canPrepare} onClick={() => void operation.prepare(state.action!, true)}>Prepare current selection</Button>}
  </div>
}

export function BulkRowEditor({ operation, definition, fieldEditors = {}, canPrepare }: {
  operation: RemoteBulkOperation; definition: TableDefinition; fieldEditors?: Readonly<Record<string, RowFieldEditor>>; canPrepare: boolean
}) {
  const state = useSyncExternalStore(operation.subscribe, operation.getSnapshot, operation.getSnapshot)
  const prepared = state.preparation
  if (['preparing', 'changed', 'submitting', 'uncertain', 'checking'].includes(state.phase))
    return <BulkPreparationRecovery operation={operation} state={state} canPrepare={canPrepare} />
  if (prepared?.mode !== 'multiple') return null
  const columns = definition.columns.filter(column => !fieldEditors[column.id]?.excluded && !fieldEditors[column.id]?.readOnly)
  const invalid = !Object.keys(state.fields).length || Object.values(state.fields).some(field => field.errors.length || field.needsReconciliation)
  return <div className="space-y-4">
    <p>{prepared.targetCount} selected records</p>
    {state.message && <p role="alert">{state.message}</p>}
    {columns.map(column => {
      const summary = prepared.fields.find(item => item.columnId === column.id)
      if (!summary) return null
      return <Field key={column.id} column={column} summary={summary} edit={fieldEditors[column.id]}
        field={state.fields[column.id]} disabled={false} errors={state.problem?.fieldErrors?.[column.id] ?? []}
        onChange={value => { operation.change(column.id, value) }} />
    })}
    {state.review ? <section aria-label="Reviewed changes" className="space-y-2 rounded-md border p-3">
      <h3 className="font-semibold">Apply changes to {state.review.targetCount} selected records?</h3>
      <dl className="space-y-2">{state.review.changes.map(change => <div key={change.columnId}>
        <dt>{columns.find(column => column.id === change.columnId)?.title ?? 'Field'}</dt>
        <dd className="text-sm text-muted-foreground">{change.intent === 'clear' ? 'Clear value' : display(change.value)}</dd>
      </div>)}</dl>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void operation.apply()}>Apply changes</Button>
        <Button variant="outline" onClick={() => void operation.reconcile('cancel')}>Cancel review</Button>
      </div>
    </section> : <Button disabled={invalid || state.phase === 'reviewing'} onClick={() => void operation.review()}>
      {state.phase === 'reviewing' ? 'Reviewing…' : 'Review changes'}
    </Button>}
  </div>
}
