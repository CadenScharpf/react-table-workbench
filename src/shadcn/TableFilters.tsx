import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Debouncer } from '@tanstack/pacer'
import { Button } from '../ui/button.js'
import { Input } from '../ui/input.js'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover.js'
import { decodeWorkingView, type ColumnDefinition, type FilterOperator, type TableDefinition, type WorkingView } from '../contracts/index.js'
import { addValue, changeOperator, countNodes, draftFilter, newPredicate, parseFilter, parsePredicate, type DraftFilter, type DraftPredicate } from './filterDraft.js'
import { scalarInputType } from './ScalarInput.js'

const labels: Partial<Record<FilterOperator, string>> = { eq: 'Equals', ne: 'Does not equal', contains: 'Contains', startsWith: 'Starts with', endsWith: 'Ends with',
  lt: 'Less than / before', lte: 'At most / on or before', gt: 'Greater than / after', gte: 'At least / on or after',
  isNull: 'Is blank', isNotNull: 'Is not blank', in: 'Is one of', notIn: 'Is not one of', between: 'Between' }
type Props = { definition: Pick<TableDefinition, 'columns' | 'limits' | 'capabilities'>; view: WorkingView; scopeKey?: string; disabled?: boolean; onChange: (change: (view: WorkingView) => WorkingView) => void; onClear?: () => void
  draft?: ReturnType<typeof useViewFilterDraft> }

export function TableSearch({ value, onChange, scopeKey = '', maxLength = 1000, disabled = false, draftOwner, compact = false, placeholder }: {
  value: string; onChange: (text: string) => void; scopeKey?: string; maxLength?: number; disabled?: boolean
  draftOwner?: { registerSearchDraft(cancel: () => void): () => void }
  compact?: boolean
  placeholder?: string
}) {
  const id = useId(), inputRef = useRef<HTMLInputElement>(null), callback = useRef(onChange)
  callback.current = onChange
  const [debouncer] = useState(() => new Debouncer((text: string) => callback.current(text), { wait: 250 }))
  const [draft, setDraft] = useState({ text: value, canonical: value, scopeKey, maxLength })
  const current = draft.canonical === value && draft.scopeKey === scopeKey && draft.maxLength === maxLength
  const input = current ? draft.text : value
  if (!current) setDraft({ text: value, canonical: value, scopeKey, maxLength })
  useLayoutEffect(() => { debouncer.cancel(); return () => debouncer.cancel() }, [value, scopeKey, maxLength, debouncer])
  useLayoutEffect(() => draftOwner?.registerSearchDraft(() => {
    debouncer.cancel(); setDraft({ text: value, canonical: value, scopeKey, maxLength })
  }), [draftOwner, value, scopeKey, maxLength, debouncer])
  const immediate = (text: string) => {
    debouncer.cancel(); setDraft({ text, canonical: value, scopeKey, maxLength }); onChange(text)
  }
  return <div className={compact ? 'workbench-search' : 'space-y-1'}><label htmlFor={id} className={compact ? 'sr-only' : undefined}>Search all text columns</label>
    <div className="flex gap-2"><Input id={id} ref={inputRef} aria-label="Search table" aria-describedby={id + '-status'} value={input} placeholder={placeholder}
      maxLength={maxLength} disabled={disabled} onChange={event => {
        const text = event.target.value.slice(0, maxLength)
        setDraft({ text, canonical: value, scopeKey, maxLength })
        if (text) debouncer.maybeExecute(text); else immediate('')
      }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); immediate(input) } }} />
      <Button type="button" variant={compact ? 'ghost' : 'outline'} size={compact ? 'icon' : 'default'} aria-label="Clear search" disabled={disabled || !input && !value}
        onClick={() => { immediate(''); inputRef.current?.focus() }}>{compact ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg> : 'Clear'}</Button></div>
    <p id={id + '-status'} aria-live="polite" className={compact ? 'sr-only' : 'text-xs text-muted-foreground'}>{input !== value ? 'Search pending. Press Enter to apply now.' : 'Search applied.'}</p>
  </div>
}

export function PredicateEditor({ node, columns, onChange, onRemove }: {
  node: DraftPredicate; columns: readonly ColumnDefinition[]; onChange: (value: DraftPredicate) => void; onRemove: () => void
}) {
  const column = columns.find(column => column.id === node.columnId)
  if (!column) return <div role="alert">This filter column is unavailable. <Button type="button" onClick={onRemove}>Remove condition</Button></div>
  const set = node.operator === 'in' || node.operator === 'notIn'
  return <div role="group" aria-label={`${column.title} ${labels[node.operator] ?? node.operator} condition`} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
    <label>Column <select className="rounded-md border p-1" value={column.id} onChange={event => onChange(newPredicate(columns.find(column => column.id === event.target.value)!))}>
      {columns.map(column => <option key={column.id} value={column.id}>{column.title}</option>)}
    </select></label>
    <label>Rule <select className="rounded-md border p-1" value={node.operator}
      onChange={event => onChange(changeOperator(column, event.target.value as FilterOperator, node.values))}>
      {column.filterOperators.map(operator => <option key={operator} value={operator}>{labels[operator] ?? operator}</option>)}
    </select></label>
    {node.values.map((value, index) => <label key={index} className="flex items-center gap-1">Value {index + 1}
      {value.blank ? <span>(Blanks)</span> : column.kind === 'boolean' ? <select aria-label={`Value ${index + 1}`} value={value.text}
        className="rounded-md border p-1" onChange={event => onChange({ ...node, values: node.values.map((current, at) => at === index ? { text: event.target.value } : current) })}>
        <option value="true">True</option><option value="false">False</option></select> :
        <Input className="w-40" aria-label={`Value ${index + 1}`} value={value.text} maxLength={column.maxLength}
          type={scalarInputType(column, value.text)} step="any"
          inputMode={['integer', 'bigint'].includes(column.kind) ? 'numeric' : column.kind === 'decimal' ? 'decimal' : undefined}
          onChange={event => onChange({ ...node, values: node.values.map((current, at) => at === index ? { text: event.target.value } : current) })} />}
      {set && <Button type="button" size="sm" variant="ghost" aria-label={`Remove value ${index + 1}`}
        onClick={() => onChange({ ...node, values: node.values.filter((_, at) => at !== index) })}>×</Button>}
    </label>)}
    {set && <><Button type="button" size="sm" variant="outline" disabled={node.values.length >= 1000}
      onClick={() => onChange({ ...node, values: [...node.values, addValue(column)] })}>Add value</Button>
      {column.nullable && !node.values.some(value => value.blank) && <Button type="button" size="sm" variant="outline"
        onClick={() => onChange({ ...node, values: [...node.values, { text: '', blank: true }] })}>Include blanks</Button>}
      {!node.values.length && <span className="text-xs">{node.operator === 'in' ? 'No selected values: no rows match.' : 'No excluded values: all rows match.'}</span>}</>}
    <Button type="button" size="sm" variant="outline" onClick={onRemove}>Remove condition</Button>
  </div>
}

function FilterNode({ node, columns, onChange, onRemove, depth, maxDepth, remaining }: {
  node: DraftFilter; columns: readonly ColumnDefinition[]; onChange: (value: DraftFilter) => void; onRemove: () => void; depth: number; maxDepth: number; remaining: number
}) {
  if (node.kind === 'predicate') return <PredicateEditor node={node} columns={columns} onChange={onChange} onRemove={onRemove} />
  return <fieldset className="space-y-2 rounded-md border p-2"><legend className="px-1">{depth === 1 ? 'Advanced filters' : 'Nested group'}</legend>
    <div className="flex flex-wrap gap-2"><label>Match <select className="rounded-md border p-1" value={node.kind}
      onChange={event => onChange({ ...node, kind: event.target.value as 'and' | 'or' })}><option value="and">all (AND)</option><option value="or">any (OR)</option></select></label>
      <Button type="button" size="sm" variant="outline" onClick={onRemove}>Remove group</Button></div>
    <div className="space-y-2 border-l-2 pl-3">{node.children.map((child, index) => <FilterNode key={index} node={child} columns={columns}
      depth={depth + 1} maxDepth={maxDepth} remaining={remaining} onChange={value => onChange({ ...node, children: node.children.map((current, at) => at === index ? value : current) })}
      onRemove={() => { const children = node.children.filter((_, at) => at !== index); if (children.length) onChange({ ...node, children }); else onRemove() }} />)}
      <div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" disabled={!columns.length || remaining < 1 || depth + 1 > maxDepth}
        onClick={() => onChange({ ...node, children: [...node.children, newPredicate(columns[0]!)] })}>Add condition</Button>
        <Button type="button" size="sm" variant="outline" disabled={!columns.length || remaining < 2 || depth + 2 > maxDepth}
          onClick={() => onChange({ ...node, children: [...node.children, { kind: 'and', children: [newPredicate(columns[0]!)] }] })}>Add nested group</Button></div>
    </div>
  </fieldset>
}

/** A host can retain unapplied filters while responsive panel presentation changes. */
export function useViewFilterDraft(view: WorkingView, scopeKey?: string) {
  const sourceKey = JSON.stringify([scopeKey, view.columnFilters, view.advancedFilter])
  const [source, setSource] = useState(sourceKey)
  const [draftColumns, setColumns] = useState(() => view.columnFilters.map(filter => draftFilter(filter) as DraftPredicate))
  const [advanced, setAdvanced] = useState<DraftFilter | null>(() => view.advancedFilter ? draftFilter(view.advancedFilter) : null)
  const [error, setError] = useState<string>()
  // Reconcile external filters without replacing the form and losing keyboard focus.
  if (source !== sourceKey) {
    setSource(sourceKey)
    setColumns(view.columnFilters.map(filter => draftFilter(filter) as DraftPredicate))
    setAdvanced(view.advancedFilter ? draftFilter(view.advancedFilter) : null)
    setError(undefined)
  }
  return { draftColumns, setColumns, advanced, setAdvanced, error, setError }
}

function FilterForm({ definition, view, onChange, disabled, onClear, scopeKey, draft }: Props) {
  const localDraft = useViewFilterDraft(view, scopeKey)
  const { draftColumns, setColumns, advanced, setAdvanced, error, setError } = draft ?? localDraft
  const columns = definition.columns.filter(column => column.filterOperators.length)
  const remaining = definition.limits.filterNodes - draftColumns.reduce((sum, filter) => sum + countNodes(filter), countNodes(advanced))
  const apply = () => {
    try {
      const schema = new Map(columns.map(column => [column.id, column]))
      const columnFilters = draftColumns.map(filter => parsePredicate(filter, schema)), advancedFilter = advanced ? parseFilter(advanced, schema) : null
      decodeWorkingView({ ...view, columnFilters, advancedFilter }, definition.columns, definition.limits)
      onChange(current => ({ ...current, columnFilters, advancedFilter })); setError(undefined)
    } catch { setError('Check the condition values before applying. Remove a condition or group if the filter is too complex.') }
  }
  return <fieldset disabled={disabled || !definition.capabilities.filtering} className="mt-3 min-w-0 space-y-3">
    <div aria-label="Active filters" className="flex flex-wrap gap-2">{view.globalSearch && <span className="rounded border px-2 py-1">Search: {view.globalSearch}</span>}
      {view.columnFilters.map((filter, index) => <Button type="button" key={index} size="sm" variant="outline"
        onClick={() => onChange(current => ({ ...current, columnFilters: current.columnFilters.filter((_, at) => at !== index) }))}>
        Remove {columns.find(column => column.id === filter.columnId)?.title ?? 'Column'} {filter.operator}</Button>)}
      {view.advancedFilter && <Button type="button" size="sm" variant="outline" onClick={() => onChange(current => ({ ...current, advancedFilter: null }))}>Remove advanced filters</Button>}
    </div>
    {draftColumns.map((filter, index) => <PredicateEditor key={index} node={filter} columns={columns}
      onChange={value => setColumns(current => current.map((filter, at) => at === index ? value : filter))}
      onRemove={() => setColumns(current => current.filter((_, at) => at !== index))} />)}
    <Button type="button" variant="outline" disabled={!columns.length || remaining < 1} onClick={() => setColumns(current => [...current, newPredicate(columns[0]!)])}>Add column filter</Button>
    {advanced ? <FilterNode node={advanced} columns={columns} onChange={setAdvanced} onRemove={() => setAdvanced(null)} depth={1}
      maxDepth={definition.limits.filterDepth} remaining={remaining} /> : <Button type="button" variant="outline"
      disabled={!columns.length || remaining < 2 || definition.limits.filterDepth < 2}
      onClick={() => setAdvanced({ kind: 'and', children: [newPredicate(columns[0]!)] })}>Add advanced group</Button>}
    {error && <p role="alert">{error}</p>}
    <div className="flex gap-2"><Button type="button" onClick={apply}>Apply filters</Button>
      <Button type="button" data-workbench-clear-filters="" variant="outline" onClick={() => { setColumns([]); setAdvanced(null); setError(undefined)
        if (onClear) onClear(); else onChange(current => ({ ...current, globalSearch: '', columnFilters: [], advancedFilter: null })) }}>Clear all filters</Button></div>
  </fieldset>
}

export function ViewFilterEditor(props: Props) {
  return <FilterForm {...props} />
}

export function TableFilters(props: Props) {
  const content = useRef<HTMLDivElement>(null)
  const active = !!(props.view.globalSearch.trim() || props.view.columnFilters.length || props.view.advancedFilter)
  return <Popover><PopoverTrigger asChild><Button type="button" variant="outline" aria-label="Search and filters" title="Search and filters"
    disabled={props.disabled || !props.definition.capabilities.filtering} data-active={active} aria-description={active ? 'Filters applied' : undefined}
    className={active ? 'text-primary' : undefined}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 4h16l-6 7v7l-4 2v-9z" /></svg>
    Filters
  </Button></PopoverTrigger><PopoverContent ref={content} align="end" aria-label="Search and filters"
    onOpenAutoFocus={event => {
      const clear = content.current?.querySelector<HTMLButtonElement>('[data-workbench-clear-filters]:not(:disabled)')
      if (clear) { event.preventDefault(); clear.focus() }
    }}
    className="max-h-[min(70vh,var(--radix-popover-content-available-height))] w-[min(90vw,40rem)] overflow-y-auto">
    <h2 className="font-medium">Search and filters</h2><ViewFilterEditor {...props} />
  </PopoverContent></Popover>
}
