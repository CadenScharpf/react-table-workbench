import type { AccessorFnColumnDef, AccessorKeyColumnDef, ColumnOrderState, ColumnPinningState,
  ColumnSizingState, ColumnVisibilityState, PaginationState, SortingState } from '@tanstack/react-table'
import type { ReactNode } from 'react'
import type { LocalFeatures } from './features.js'
import type { Count } from '../contracts/types.js'

export interface LocalTableState {
  sorting: SortingState
  pagination: PaginationState
  columnOrder: ColumnOrderState
  columnVisibility: ColumnVisibilityState
  columnSizing: ColumnSizingState
  columnPinning: ColumnPinningState
}
export type LocalInitialState = Partial<Omit<LocalTableState, 'pagination'>> & { pagination?: Partial<PaginationState> }
export type ColumnPin = 'left' | 'right' | null
export interface TableCommands {
  setSort(sorting: SortingState): void
  toggleSort(columnId: string, options?: { multiple?: boolean; descendingFirst?: boolean }): void
  setPage(pageIndex: number): void
  setPageSize(pageSize: number): void
  setColumnVisibility(columnId: string, visible: boolean): void
  setColumnOrder(columnIds: readonly string[]): void
  setColumnWidth(columnId: string, width: number): void
  setColumnPin(columnId: string, pin: ColumnPin): void
}
export interface CellPresentation<TRecord, TValue = unknown> {
  readonly record: TRecord
  readonly rowId: string
  readonly columnId: string
  readonly value: TValue
  readonly commands: TableCommands
}
type AuthoringFields = 'accessorFn' | 'accessorKey' | 'size' | 'minSize' | 'maxSize' | 'enableSorting' | 'enableHiding' | 'enablePinning' | 'enableResizing'
type AccessorFields<TRecord extends object, TValue> =
  | Pick<AccessorFnColumnDef<LocalFeatures, TRecord, TValue>, Extract<AuthoringFields, keyof AccessorFnColumnDef<LocalFeatures, TRecord, TValue>>>
  | Pick<AccessorKeyColumnDef<LocalFeatures, TRecord, TValue>, Extract<AuthoringFields, keyof AccessorKeyColumnDef<LocalFeatures, TRecord, TValue>>>

/** TanStack accessor/column authoring, with presentation callbacks limited to records and commands. */
export type DataColumnDef<TRecord extends object, TValue = unknown> = AccessorFields<TRecord, TValue> & {
  readonly id: string
  readonly header: string
  readonly cell?: (context: CellPresentation<TRecord, TValue>) => ReactNode
  readonly compare?: (left: TValue, right: TValue) => number
}
export interface LocalTableOptions<TRecord extends object> {
  readonly records: readonly TRecord[]
  readonly columns: readonly DataColumnDef<TRecord>[]
  readonly getRowId: (record: TRecord) => string
  readonly initialState?: LocalInitialState
  readonly state?: LocalTableState
  readonly onStateChange?: (state: LocalTableState) => void
}
export interface HeaderModel {
  readonly id: string
  readonly title: string
  readonly canSort: boolean
  readonly direction: false | 'asc' | 'desc'
  readonly width: number
  readonly canResize: boolean
  readonly minWidth: number
  readonly maxWidth: number
  readonly pin: ColumnPin
  readonly pinOffset: number
}
export interface CellModel extends HeaderModel {
  readonly columnId: string
  readonly value: unknown
  readonly content: ReactNode
}
export interface RowModel<TRecord> {
  readonly id: string
  readonly original: TRecord
  readonly cells: readonly CellModel[]
}
export interface TableModel<TRecord extends object> {
  readonly headers: readonly HeaderModel[]
  readonly rows: readonly RowModel<TRecord>[]
  readonly tree?: readonly GroupModel[]
  readonly state: {
    readonly sorting: readonly Readonly<SortingState[number]>[]
    readonly pagination: Readonly<PaginationState>
    readonly columnOrder: readonly string[]
    readonly columnVisibility: Readonly<ColumnVisibilityState>
    readonly columnSizing: Readonly<ColumnSizingState>
    readonly columnPinning: { readonly start?: readonly string[]; readonly end?: readonly string[] }
  }
  readonly counts: { readonly total: number | Count; readonly pageCount: number | Count; readonly groups?: Count }
  readonly commands: TableCommands
}
export interface GroupModel {
  readonly id: string
  readonly label: string
  readonly matchingCount: Count
  readonly aggregates: readonly { readonly label: string; readonly value: string }[]
  readonly expanded: boolean
  readonly phase: 'idle' | 'loading' | 'ready' | 'error'
  readonly error?: string
  readonly children: readonly GroupModel[]
  readonly rowIds: readonly string[]
  readonly pageIndex: number
  readonly pageCount: Count
  readonly pagingUnit: 'groups' | 'rows'
  toggle(): void
  retry(): void
  setPage(index: number): void
}
