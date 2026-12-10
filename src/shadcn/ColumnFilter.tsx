import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Debouncer } from '@tanstack/pacer'
import { Button } from '../ui/button.js'
import { Checkbox } from '../ui/checkbox.js'
import { Input } from '../ui/input.js'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover.js'
import { decodeWorkingView, type ColumnDefinition, type Filter, type Predicate, type Scalar, type TableDefinition, type WorkingView } from '../contracts/index.js'
import type { FilterValuesState, RemoteTableController } from '../remote/index.js'
import { PredicateEditor } from './TableFilters.js'
import { changeOperator, draftFilter, newPredicate, parsePredicate, type DraftPredicate } from './filterDraft.js'

type Props = {
  controller: RemoteTableController; definition: TableDefinition; column: ColumnDefinition; title: string; view: WorkingView
  onChange: (change: (view: WorkingView) => WorkingView) => void; compact?: boolean; mode?: 'auto' | 'values' | 'conditions'
  /** A source may supply comparison-profile equality; the renderer never guesses SQL comparison rules. */
  valueKey?: (value: Scalar) => string
}
const scalarKey = (value: Scalar) => JSON.stringify([value.kind, value.kind === 'null' ? null : value.value])
const scalarLabel = (value: Scalar) => value.kind === 'null' ? '(Blanks)' : value.value === '' ? '(Empty text)' : String(value.value)
const empty: FilterValuesState = Object.freeze({ values: [], hasMore: false, isPending: false, isFetching: false, isError: false, error: undefined })
const noSubscribe = () => () => {}
const noSnapshot = () => empty
const references = (filter: Filter | null, id: string): boolean => !!filter && (filter.kind === 'predicate' ? filter.columnId === id : filter.children.some(child => references(child, id)))

export function ColumnFilter(props: Props) {
  const [open, setOpen] = useState(false)
  if (!props.definition.capabilities.filtering || !props.column.filterOperators.length) return null
  const active = props.view.columnFilters.some(filter => filter.columnId === props.column.id) || references(props.view.advancedFilter, props.column.id)
  return <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild>
    <Button size="icon" variant="ghost" aria-label={`Filter ${props.title}`} title={`Filter ${props.title}${active ? ' (active)' : ''}`}
      draggable={false} data-active={active} aria-description={active ? 'Filter applied' : undefined}
      onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}
      onDragStart={event => { event.preventDefault(); event.stopPropagation() }}
      className={`workbench-column-filter ${props.compact ? 'size-4 p-0' : 'size-7'} shrink-0 cursor-pointer! text-muted-foreground`}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 4h16l-6 7v7l-4 2v-9z" /></svg>
    </Button></PopoverTrigger><PopoverContent align="start" aria-label={`Filter ${props.title}`}
      className="max-h-[min(75vh,var(--radix-popover-content-available-height))] w-[min(90vw,32rem)] overflow-y-auto"
      onClick={event => event.stopPropagation()}>
      {open && <ColumnFilterForm {...props} key={JSON.stringify(props.view.columnFilters.filter(filter => filter.columnId === props.column.id))} onClose={() => setOpen(false)} />}
    </PopoverContent></Popover>
}

function ColumnFilterForm({ controller, definition, column, title, view, onChange, onClose, mode = 'auto', valueKey = scalarKey }: Props & { onClose: () => void }) {
  const table = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const own = view.columnFilters.filter(filter => filter.columnId === column.id)
  const existing = own.length === 1 && (own[0]!.operator === 'in' || own[0]!.operator === 'notIn') ? own[0] as Extract<Predicate, { operator: 'in' | 'notIn' }> : undefined
  const lookup = controller.supportsFilterValues(column.id)
  const [style, setStyle] = useState<'values' | 'conditions' | null>(!lookup || mode === 'conditions' || own.length && !existing ? 'conditions' :
    existing || mode === 'values' || column.kind === 'boolean' ? 'values' : column.kind === 'text' ? null : 'conditions')
  const [search, setSearch] = useState(''), [debounced, setDebounced] = useState('')
  const [debouncer] = useState(() => new Debouncer(setDebounced, { wait: 250 }))
  useEffect(() => () => debouncer.cancel(), [debouncer])
  const limit = mode === 'auto' && column.kind === 'text' ? 51 : 100
  const source = useMemo(() => {
    if (!lookup || style === 'conditions' || !table.query) return undefined
    try { return { model: controller.observeFilterValues(column.id, debounced, limit) } }
    catch { return { error: 'Filter values are unavailable. Update the search or use conditions.' } }
  }, [controller, column.id, debounced, limit, lookup, style, table.query])
  const observed = useSyncExternalStore(source?.model?.subscribe ?? noSubscribe, source?.model?.getSnapshot ?? noSnapshot, noSnapshot)
  useEffect(() => () => source?.model?.dispose(), [source])
  const choices = source?.error ? { ...empty, isError: true, error: source.error } : observed
  const showValues = lookup && (style === 'values' || style === null && !choices.isPending && !choices.isError && !choices.hasMore && choices.values.length <= 50)
  const [all, setAll] = useState(existing?.operator !== 'in'), [selection, setSelection] = useState<readonly Scalar[]>(existing?.values ?? [])
  const [selectionChanged, setSelectionChanged] = useState(false)
  const [conditions, setConditions] = useState<DraftPredicate[]>(own.length ? own.map(filter => draftFilter(filter) as DraftPredicate) : [
    changeOperator(column, column.kind === 'text' && column.filterOperators.includes('contains') ? 'contains' : column.filterOperators.includes('eq') ? 'eq' : column.filterOperators[0]!),
  ])
  const [error, setError] = useState<string>()
  const selectedKeys = new Set(selection.map(valueKey)), available = new Map(choices.values.map(value => [valueKey(value), value]))
  for (const value of selection) if (!available.has(valueKey(value))) available.set(valueKey(value), value)
  const replace = (current: WorkingView, filters: readonly Predicate[]): WorkingView => ({ ...current,
    columnFilters: [...current.columnFilters.filter(filter => filter.columnId !== column.id), ...filters] })
  const clear = () => { onChange(current => replace(current, [])); onClose() }
  const apply = () => {
    try {
      let filters: readonly Predicate[]
      if (showValues) {
        if (all && !selection.length) { clear(); return }
        const complete = !choices.hasMore && !search && !choices.isFetching && !choices.isError
        if (!all && selectionChanged && complete && choices.values.length && selection.length === choices.values.length && choices.values.every(value => selectedKeys.has(valueKey(value)))) { clear(); return }
        filters = [{ kind: 'predicate', columnId: column.id, operator: all ? 'notIn' : 'in',
          values: selection
            .map(value => { if (value.kind === 'binary' || value.kind === 'unsupported') throw new Error(); return value }) }]
      } else filters = conditions.map(filter => parsePredicate(filter, new Map([[column.id, column]])))
      decodeWorkingView(replace(view, filters), definition.columns, definition.limits)
      onChange(current => replace(current, filters)); onClose()
    } catch { setError('Check the condition values and filter limits before applying. Choose at most 1,000 individual values.') }
  }
  return <div className="space-y-3"><h2 className="font-medium">Filter {title}</h2>
    {references(view.advancedFilter, column.id) && <p className="text-xs text-muted-foreground">This column also has an advanced filter. Edit that condition in the table’s advanced filters.</p>}
    {style === null && choices.isPending && <p role="status">Loading filter choices…</p>}
    {choices.isError && style !== 'conditions' && <p role="alert">{choices.error} <Button size="sm" variant="outline" onClick={() => source?.model?.retry()}>Retry values</Button></p>}
    {showValues ? <>
      <Input type="search" aria-label={`Search ${title} values`} placeholder="Search values…" value={search} maxLength={definition.limits.searchLength}
        onChange={event => { setStyle('values'); setSearch(event.target.value); debouncer.maybeExecute(event.target.value) }} />
      <label className="flex items-center gap-2 text-sm"><Checkbox aria-label="Select all values" checked={!selection.length ? all : 'indeterminate'}
        onCheckedChange={checked => { setStyle('values'); setSelectionChanged(true); setAll(checked === true); setSelection([]) }} />Select All</label>
      {(choices.isPending || search !== debounced) && <p role="status">Loading values…</p>}
      <div className="max-h-64 space-y-1 overflow-y-auto" aria-label="Filter values">{[...available.values()].map(value => <label key={valueKey(value)} className="flex items-center gap-2 text-sm">
        <Checkbox aria-label={scalarLabel(value)} checked={all ? !selectedKeys.has(valueKey(value)) : selectedKeys.has(valueKey(value))}
          onCheckedChange={() => { setStyle('values'); setSelectionChanged(true); setSelection(current => selectedKeys.has(valueKey(value)) ? current.filter(item => valueKey(item) !== valueKey(value)) : [...current, value]) }} />
        <span className="break-all">{scalarLabel(value)}</span>{!choices.values.some(item => valueKey(item) === valueKey(value)) && <span className="text-xs text-muted-foreground">Saved choice</span>}
      </label>)}</div>
      {!available.size && !choices.isPending && !choices.isError && <p className="text-sm">No matching values.</p>}
      {choices.hasMore && <Button size="sm" variant="outline" disabled={choices.isFetching} onClick={() => source?.model?.loadMore()}>Load more values</Button>}
      <Button size="sm" variant="ghost" onClick={() => setStyle('conditions')}>Use conditions</Button>
    </> : (style !== null || !choices.isPending) && <>
      {conditions.map((node, index) => <PredicateEditor key={index} node={node} columns={[column]} onChange={next => setConditions(current => current.map((item, at) => at === index ? next : item))}
        onRemove={() => setConditions(current => current.filter((_, at) => at !== index))} />)}
      <Button size="sm" variant="outline" disabled={conditions.length >= definition.limits.filterNodes} onClick={() => setConditions(current => [...current, newPredicate(column)])}>Add condition</Button>
      {lookup && mode !== 'conditions' && <Button size="sm" variant="ghost" onClick={() => setStyle('values')}>Use checkbox list</Button>}
    </>}
    {error && <p role="alert">{error}</p>}
    <div className="flex gap-2 border-t pt-3"><Button size="sm" disabled={showValues && (choices.isPending || choices.isError || search !== debounced) || style === null && choices.isPending}
      onClick={apply}>Apply filter</Button><Button size="sm" variant="outline" onClick={clear}>Clear filter</Button></div>
  </div>
}
