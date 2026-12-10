import type { WorkingView } from '../contracts/index.js'
import type { LocalTableState } from './types.js'
import type { RecordTableCommand } from './useRecordTable.js'

/** One projection serves live remote models and controlled saved-document forms. */
export function workingLayout(view: WorkingView | undefined, pageIndex = 0): LocalTableState {
  return {
    sorting: view?.sorts.map(sort => ({ id: sort.columnId, desc: sort.direction === 'desc' })) ?? [],
    pagination: { pageIndex, pageSize: view?.pageSize ?? 50 }, columnOrder: view?.columns.map(column => column.id) ?? [],
    columnVisibility: Object.fromEntries(view?.columns.map(column => [column.id, column.visible]) ?? []),
    columnSizing: Object.fromEntries(view?.columns.flatMap(column => column.width === null ? [] : [[column.id, column.width]]) ?? []),
    columnPinning: { start: view?.columns.filter(column => column.pin === 'left').map(column => column.id) ?? [],
      end: view?.columns.filter(column => column.pin === 'right').map(column => column.id) ?? [] },
  }
}
/** Merge only a command's intent into the latest document, retaining unrelated edits. */
export function applyWorkingLayout(view: WorkingView, next: LocalTableState, command: RecordTableCommand): WorkingView {
  if (command.kind === 'sort') return { ...view, sorts: next.sorting.map(sort => ({ columnId: sort.id, direction: sort.desc ? 'desc' : 'asc' })) }
  if (command.kind === 'pageSize') return { ...view, pageSize: next.pagination.pageSize }
  const byId = new Map(view.columns.map(column => [column.id, column]))
  const order = command.kind === 'order' ? next.columnOrder : view.columns.map(column => column.id)
  return { ...view, columns: order.flatMap(id => {
    const column = byId.get(id)
    if (!column) return []
    if (!('id' in command) || command.id !== id) return [column]
    return [{ ...column, visible: command.kind === 'visibility' ? next.columnVisibility[id] !== false : column.visible,
      width: command.kind === 'width' ? next.columnSizing[id] ?? column.width : column.width,
      pin: command.kind === 'pin' ? next.columnPinning.start?.includes(id) ? 'left' as const : next.columnPinning.end?.includes(id) ? 'right' as const : null : column.pin }]
  }) }
}
