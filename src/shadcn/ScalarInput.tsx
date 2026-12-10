import { Input } from '../ui/input.js'
import { Textarea } from '../ui/textarea.js'
import { decodeScalar, type ColumnDefinition, type Scalar } from '../contracts/index.js'
import type { RowFieldEditor } from './RemoteRowEditor.js'

export function scalarInputType(column: Pick<ColumnDefinition, 'kind' | 'scale'>, value: string) {
  const nativePrecision = (column.scale ?? 0) <= 3 && !/\.\d{4,}$/.test(value)
  return column.kind === 'date' ? 'date' : column.kind === 'localDateTime' && nativePrecision ? 'datetime-local' :
    column.kind === 'time' && nativePrecision ? 'time' : 'text'
}

/** Native date/time controls omit zero seconds; canonical values always retain them. */
export function inputScalar(text: string, column: ColumnDefinition, emptyAsNull = true): Scalar {
  if (emptyAsNull && text === '' && column.nullable) return decodeScalar({ kind: 'null' }, column)
  const normalized = column.kind === 'localDateTime' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text) ||
    column.kind === 'time' && /^\d{2}:\d{2}$/.test(text) ? text + ':00' : text
  return decodeScalar({ kind: column.kind, value: column.kind === 'integer' ? /^-?(0|[1-9]\d*)$/.test(text) ? Number(text) : NaN :
    column.kind === 'boolean' ? text === 'true' ? true : text === 'false' ? false : undefined : normalized }, column)
}

/** The same controls serve current-row drafts and explicit row creation. */
export function ScalarInput({ column, editor, value, onChange, disabled, allowIncomplete, explicitValue, ...accessibility }: {
  column: Pick<ColumnDefinition, 'kind' | 'nullable' | 'maxLength' | 'scale'>; editor?: RowFieldEditor; value: string; onChange: (text: string) => void
  disabled?: boolean; allowIncomplete?: boolean; explicitValue?: boolean; id: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string; 'data-row-panel-field'?: string
}) {
  if (column.kind === 'boolean' && !column.nullable && !explicitValue) return <input {...accessibility} type="checkbox" checked={value === 'true'} disabled={disabled}
    onChange={event => onChange(String(event.target.checked))} />
  if (column.kind === 'boolean') return <select {...accessibility} className="w-full rounded-md border bg-background p-2" value={value} disabled={disabled}
    onChange={event => onChange(event.target.value)}><option value="">{explicitValue ? 'Choose a value' : 'None'}</option><option value="true">Yes</option><option value="false">No</option></select>
  if (editor?.type === 'multiline') return <Textarea {...accessibility} maxLength={column.maxLength} value={value} disabled={disabled} onChange={event => onChange(event.target.value)} />
  if (editor?.options?.length) {
    const multiple = editor.type === 'multiselect', current = multiple ? value.split(',').map(item => item.trim()).filter(Boolean) : [value]
    const options = [...editor.options, ...current.filter(value => value && !editor.options!.includes(value))]
    return <select {...accessibility} multiple={multiple} className="w-full rounded-md border bg-background p-2" value={multiple ? current : value} disabled={disabled}
      onChange={event => onChange(multiple ? [...event.target.selectedOptions].map(option => option.value).join(',') : event.target.value)}>
      {!multiple && <option value="">{column.nullable && !explicitValue ? 'None' : 'Choose a value'}</option>}
      {options.map(option => <option key={option} value={option}>{option}{!editor.options!.includes(option) ? ' (current)' : ''}</option>)}
    </select>
  }
  // Native controls reject more than three fractional digits even when step="any".
  return <Input {...accessibility} maxLength={column.maxLength} value={value} disabled={disabled} step="any"
    type={allowIncomplete ? 'text' : scalarInputType(column, value)}
    inputMode={['integer', 'bigint'].includes(column.kind) ? 'numeric' : column.kind === 'decimal' ? 'decimal' : undefined}
    onChange={event => onChange(event.target.value)} />
}
