import { useMemo, useRef, useState } from 'react'
import { useTable, type ColumnDef, type Column } from '@tanstack/react-table'
import { localFeatures, type LocalFeatures } from './features.js'
import type { DataColumnDef, HeaderModel, LocalTableOptions, LocalTableState, TableCommands, TableModel } from './types.js'
import type { Count } from '../contracts/types.js'

interface RecordTableOptions<TRecord extends object> extends LocalTableOptions<TRecord> {
  /** Accepted server count switches off client sorting/paging. Not part of local authoring. */
  readonly remoteCount?: Count
  readonly remotePagingCount?: Count
  readonly columnTitles?: Readonly<Record<string, string>>
  readonly onCommandStateChange?: (state: LocalTableState, command: RecordTableCommand) => void
}
export type RecordTableCommand = { readonly kind: 'sort' | 'page' | 'pageSize' | 'order' }
  | { readonly kind: 'visibility' | 'width' | 'pin'; readonly id: string }

function snapshot(state: LocalTableState): LocalTableState {
  return { sorting: state.sorting.map(sort => ({ ...sort })), pagination: { ...state.pagination },
    columnOrder: [...state.columnOrder], columnVisibility: { ...state.columnVisibility }, columnSizing: { ...state.columnSizing },
    columnPinning: { start: [...(state.columnPinning.start ?? [])], end: [...(state.columnPinning.end ?? [])] } }
}
function readonlyState(state: LocalTableState): TableModel<object>['state'] {
  const copy = snapshot(state)
  return Object.freeze({ ...copy, sorting: Object.freeze(copy.sorting.map(sort => Object.freeze(sort))),
    pagination: Object.freeze(copy.pagination), columnOrder: Object.freeze(copy.columnOrder),
    columnVisibility: Object.freeze(copy.columnVisibility), columnSizing: Object.freeze(copy.columnSizing),
    columnPinning: Object.freeze({ start: Object.freeze(copy.columnPinning.start), end: Object.freeze(copy.columnPinning.end) }) })
}
function boundedInteger(value: number, minimum: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError(`${name} must be a bounded integer of at least ${minimum}.`)
  return value
}
function pages(total: bigint, size: number) {
  const count = (total + BigInt(size) - 1n) / BigInt(size)
  return count > 0n ? count : 1n
}
function boundPage(index: number, size: number, total: bigint) {
  const requested = BigInt(boundedInteger(index, 0, 'Page index')), count = pages(total, size)
  return Number(requested < count ? requested : count - 1n)
}
const noEngineState = () => ({})

/** The single private TanStack engine used by local and remote model adapters. */
export function useRecordTable<TRecord extends object>(options: RecordTableOptions<TRecord>): TableModel<TRecord> {
  const { records, columns, getRowId } = options
  const definitions = useMemo(() => {
    const ids = new Set<string>()
    return columns.map(column => {
      if (!column.id || ids.has(column.id)) throw new Error('Column identities must be nonempty and unique.')
      ids.add(column.id)
      const { compare, ...definition } = column
      return { minSize: 40, maxSize: 2000, ...definition, cell: undefined,
        ...(compare ? { sortFn: (a, b, id) => compare(a.getValue(id), b.getValue(id)) } : {}) } satisfies ColumnDef<LocalFeatures, TRecord>
    })
  }, [columns])
  const data = useMemo(() => {
    const ids = new Set<string>()
    for (const record of records) {
      const id = getRowId(record)
      if (typeof id !== 'string' || !id) throw new Error('Every local record needs a nonempty stable identity.')
      if (ids.has(id)) throw new Error('Local record identities must be unique.')
      ids.add(id)
    }
    return [...records]
  }, [records, getRowId])
  const [localState, setLocalState] = useState<LocalTableState>(() => ({
    sorting: [], columnOrder: columns.map(column => column.id),
    columnVisibility: {}, columnSizing: {}, columnPinning: { start: [], end: [] }, ...options.initialState,
    pagination: { pageIndex: options.initialState?.pagination?.pageIndex ?? 0, pageSize: options.initialState?.pagination?.pageSize ?? 50 },
  }))
  const supplied = options.state ?? localState
  const pageSize = boundedInteger(supplied.pagination.pageSize, 1, 'Page size')
  const remote = options.remoteCount !== undefined
  const total = BigInt(options.remoteCount ?? records.length)
  const pagingTotal = options.remotePagingCount === undefined ? total : BigInt(options.remotePagingCount)
  const pageCount = pages(pagingTotal, pageSize)
  const pageIndex = boundPage(supplied.pagination.pageIndex, pageSize, pagingTotal)
  const state = useMemo(() => ({ ...supplied, pagination: { pageIndex, pageSize } }), [supplied, pageIndex, pageSize])
  const current = useRef(state)
  current.current = state
  const latest = useRef({ options, pagingTotal })
  latest.current = { options, pagingTotal }
  const tableOptions = useMemo(() => ({ features: localFeatures, columns: definitions, data, getRowId,
    autoResetPageIndex: false, manualPagination: remote, manualSorting: remote, state,
  }), [definitions, data, getRowId, remote, state])
  const table = useTable(tableOptions, noEngineState)
  const commands = useMemo(() => {
    const column = (id: string) => {
      const found = table.getColumn(id)
      if (!found) throw new Error('The column is not in this table.')
      return found
    }
    const publish = (change: (value: LocalTableState) => LocalTableState, command: RecordTableCommand) => {
      const next = snapshot(change(current.current)), callbacks = latest.current.options
      current.current = next
      if (callbacks.state === undefined) setLocalState(next)
      callbacks.onStateChange?.(snapshot(next))
      callbacks.onCommandStateChange?.(snapshot(next), command)
    }
    const commands: TableCommands = {
      setSort(sorting) {
        const ids = new Set<string>()
        for (const sort of sorting) {
          if (!column(sort.id).getCanSort() || ids.has(sort.id)) throw new Error('Sort columns must be supported and unique.')
          ids.add(sort.id)
        }
        publish(value => ({ ...value, sorting, pagination: { ...value.pagination, pageIndex: 0 } }), { kind: 'sort' })
      },
      toggleSort(id, options) {
        const sorting = current.current.sorting, direction = sorting.find(sort => sort.id === id)?.desc
        const first = options?.descendingFirst === true
        const next = direction === undefined ? { id, desc: first } : direction === first ? { id, desc: !first } : undefined
        commands.setSort(options?.multiple ? sorting.some(sort => sort.id === id)
          ? sorting.flatMap(sort => sort.id === id ? next ? [next] : [] : [sort])
          : [...sorting, ...(next ? [next] : [])] : next ? [next] : [])
      },
      setPage(index) {
        boundedInteger(index, 0, 'Page index')
        publish(value => ({ ...value, pagination: { ...value.pagination,
          pageIndex: boundPage(index, value.pagination.pageSize, latest.current.pagingTotal) } }), { kind: 'page' })
      },
      setPageSize(size) {
        boundedInteger(size, 1, 'Page size')
        publish(value => ({ ...value, pagination: { pageIndex: 0, pageSize: size } }), { kind: 'pageSize' })
      },
      setColumnVisibility(id, visible) {
        if (!column(id).getCanHide()) throw new Error('This column must remain visible.')
        publish(value => ({ ...value, columnVisibility: { ...value.columnVisibility, [id]: visible } }), { kind: 'visibility', id })
      },
      setColumnOrder(ids) {
        const columns = latest.current.options.columns
        if (ids.length !== columns.length || new Set(ids).size !== ids.length || ids.some(id => !columns.some(column => column.id === id))) throw new Error('Column order must contain each stable column identity once.')
        publish(value => ({ ...value, columnOrder: [...ids], columnPinning: {
          start: ids.filter(id => value.columnPinning.start?.includes(id)),
          end: ids.filter(id => value.columnPinning.end?.includes(id)),
        } }), { kind: 'order' })
      },
      setColumnWidth(id, width) {
        if (!column(id).getCanResize()) throw new Error('This column does not support resizing.')
        const definition = column(id).columnDef
        if (!Number.isFinite(width)) throw new RangeError('Column width must be finite.')
        const size = Math.max(definition.minSize ?? 40, Math.min(definition.maxSize ?? 2000, width))
        publish(value => ({ ...value, columnSizing: { ...value.columnSizing, [id]: size } }), { kind: 'width', id })
      },
      setColumnPin(id, pin) {
        if (!column(id).getCanPin()) throw new Error('This column does not support pinning.')
        publish(value => {
          const start = new Set((value.columnPinning.start ?? []).filter(key => key !== id))
          const end = new Set((value.columnPinning.end ?? []).filter(key => key !== id))
          if (pin === 'left') start.add(id)
          if (pin === 'right') end.add(id)
          return { ...value, columnPinning: { start: value.columnOrder.filter(key => start.has(key)), end: value.columnOrder.filter(key => end.has(key)) } }
        }, { kind: 'pin', id })
      },
    }
    return Object.freeze(commands)
  }, [table])
  const columnTitles = options.columnTitles
  const headers = useMemo(() => {
    const describeColumn = (column: Column<LocalFeatures, TRecord>): HeaderModel => {
      const pin = column.getIsPinned()
      return Object.freeze({ id: column.id, title: columnTitles?.[column.id] ?? String(column.columnDef.header ?? column.id),
        canSort: column.getCanSort(), direction: column.getIsSorted(), width: column.getSize(),
        canResize: column.getCanResize(), minWidth: column.columnDef.minSize ?? 40, maxWidth: column.columnDef.maxSize ?? 2000,
        pin: pin === 'start' ? 'left' : pin === 'end' ? 'right' : null,
        pinOffset: pin === 'start' ? column.getStart('start') : pin === 'end' ? column.getAfter('end') : 0 })
    }
    const visibleColumns = [...table.getStartVisibleLeafColumns(), ...table.getCenterVisibleLeafColumns(), ...table.getEndVisibleLeafColumns()]
    return Object.freeze(visibleColumns.map(describeColumn))
  }, [table, definitions, state, columnTitles])
  const rows = useMemo(() => {
    const authoring = new Map<string, DataColumnDef<TRecord>>(columns.map(column => [column.id, column]))
    return Object.freeze(table.getRowModel().rows.map(row => Object.freeze({ id: row.id, original: row.original,
      cells: Object.freeze(headers.map(header => {
        const value = row.getValue(header.id)
        const presentation = authoring.get(header.id)?.cell
        return Object.freeze({ ...header, id: `${row.id}/${header.id}`, columnId: header.id, value,
          content: presentation ? presentation({ record: row.original, rowId: row.id, columnId: header.id, value, commands }) : value == null ? '—' : String(value) })
      })),
    })))
  }, [table, headers, columns, commands, data, state])
  return useMemo(() => Object.freeze({ headers, rows, commands, state: readonlyState(state),
    counts: Object.freeze({ total: remote ? options.remoteCount! : records.length, pageCount: remote ? String(pageCount) : Number(pageCount) }) }),
  [headers, rows, commands, state, remote, options.remoteCount, records.length, pageCount])
}
