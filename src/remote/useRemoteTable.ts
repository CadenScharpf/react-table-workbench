import { applyWorkingLayout, workingLayout } from '../core/workingLayout.js'
import { useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { hashKey } from '@tanstack/react-query'
import type { ColumnDefinition, QueryResult, Scalar, TableRow } from '../contracts/index.js'
import type { DataColumnDef, GroupModel } from '../core/types.js'
import { useRecordTable } from '../core/useRecordTable.js'
import type { RemoteTableController } from './RemoteTableController.js'
import type { RemoteIdentity, RemoteSnapshot } from './types.js'
import { visibleLeaves } from './grouping.js'
import { formatRemoteValue } from './formatRemoteValue.js'

export interface RemotePresentation {
  readonly formatCell?: (column: ColumnDefinition, value: Scalar | undefined, row: TableRow) => ReactNode
}
export interface RemoteModelOptions extends RemotePresentation {
  /** Hides the retired context during render, before the host's activation effect runs. */
  readonly identity?: RemoteIdentity
  readonly rowsEnabled?: boolean
}
const display = (value: Scalar) => value.kind === 'null' ? '(blank)' : value.kind === 'unsupported' ? value.reason : String(value.value)

/** A pure model subscription; the host binding owns controller activation and cleanup. */
export function useRemoteTable(controller: RemoteTableController, presentation: RemoteModelOptions = {}) {
  const current = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const changed = presentation.identity !== undefined && hashKey([presentation.identity]) !== hashKey([current.identity])
  const snapshot: RemoteSnapshot = changed ? { ...current, identity: presentation.identity!, phase: 'idle', bootstrap: undefined, binding: undefined,
    view: undefined, result: undefined, query: undefined, groups: {}, working: undefined, drafts: {}, pageIndex: 0, error: undefined }
    : presentation.rowsEnabled === false ? { ...current, result: undefined, query: undefined, groups: {}, drafts: {} } : current
  const definition = snapshot.bootstrap?.definition
  const format = presentation.formatCell
  const columns = useMemo<readonly DataColumnDef<TableRow>[]>(() => definition?.columns.map(column => ({
    id: column.id, header: column.title, size: 160, accessorFn: row => row.values[column.id],
    enableSorting: definition.capabilities.sorting && column.sortable,
    enableHiding: definition.capabilities.columnVisibility, enablePinning: definition.capabilities.columnPinning,
    enableResizing: definition.capabilities.columnSizing,
    cell: ({ record }) => {
      const value = record.values[column.id]
      return format ? format(column, value, record) : formatRemoteValue(value)
    },
  })) ?? [], [definition, format])
  const view = snapshot.view
  const state = useMemo(() => workingLayout(view, snapshot.pageIndex), [view, snapshot.pageIndex])
  const columnTitles = useMemo(() => Object.fromEntries(view?.columns.flatMap(column => column.alias === null ? [] : [[column.id, column.alias]]) ?? []), [view])
  const leaves = useMemo(() => {
    const values = visibleLeaves(snapshot)
    const ids = new Map(values.map(leaf => [leaf.row, leaf.id]))
    return { records: values.map(leaf => leaf.row), getRowId: (row: TableRow) => ids.get(row)! }
  }, [snapshot.result, snapshot.groups])
  const model = useRecordTable({ records: leaves.records,
    columns, getRowId: leaves.getRowId, state, remoteCount: snapshot.result?.filteredRowCount ?? '0',
    remotePagingCount: snapshot.result?.kind === 'groups' ? snapshot.result.siblingGroupCount : undefined,
    columnTitles,
    onCommandStateChange: (next, command) => {
      if (command.kind === 'sort') { void controller.setSort(next.sorting.map(sort => ({ columnId: sort.id, direction: sort.desc ? 'desc' : 'asc' }))); return }
      if (command.kind === 'page') { void controller.setPage(next.pagination.pageIndex); return }
      if (command.kind === 'pageSize') { void controller.setPageSize(next.pagination.pageSize); return }
      void controller.setWorkingView(current => applyWorkingLayout(current, next, command))
    },
  })
  const title = (id: string) => view?.columns.find(column => column.id === id)?.alias ?? definition?.columns.find(column => column.id === id)?.title ?? id
  const tree = (result: QueryResult | undefined): readonly GroupModel[] => result?.kind !== 'groups' ? [] : result.groups.map(group => {
    const page = snapshot.groups[group.key], accepted = page?.expanded ? page.result : undefined
    const count = BigInt(accepted?.kind === 'groups' ? accepted.siblingGroupCount : accepted?.filteredRowCount ?? group.matchingCount)
    const size = BigInt(snapshot.query?.limit ?? 50), pages = (count + size - 1n) / size
    return Object.freeze({ id: group.key, label: group.path.map(item => `${title(item.columnId)}: ${display(item.value)}`).join(' / '),
      matchingCount: group.matchingCount, aggregates: group.aggregates.map(item => ({ label: `${title(item.columnId)} ${item.function}`, value: display(item.value) })),
      expanded: page?.expanded ?? false, phase: page?.expanded ? page.phase : 'idle', error: page?.error?.message,
      children: tree(accepted), rowIds: accepted?.kind === 'rows' ? accepted.rows.map(row => JSON.stringify([group.key, row.renderId])) : [],
      pageIndex: page?.pageIndex ?? 0, pageCount: String(pages > 0n ? pages : 1n), pagingUnit: group.hasChildren ? 'groups' : 'rows',
      toggle: () => { void controller.toggleGroup(group.key) }, retry: () => { void controller.setGroupPage(group.key, page?.pageIndex ?? 0) },
      setPage: (index: number) => { void controller.setGroupPage(group.key, index) },
    })
  })
  return { model: snapshot.result?.kind === 'groups' ? Object.freeze({ ...model, tree: tree(snapshot.result),
    counts: Object.freeze({ ...model.counts, groups: snapshot.result.siblingGroupCount }) }) : model, snapshot, controller }
}
