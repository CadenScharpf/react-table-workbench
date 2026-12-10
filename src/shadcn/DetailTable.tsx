import { useDataTable } from '../core/useDataTable.js'
import type { LocalTableOptions } from '../core/types.js'
import { DataTable, type DataTableProps } from './DataTable.js'

type DetailProps<TRecord extends object> = Omit<DataTableProps<TRecord>, 'model'> & (
  | { model: DataTableProps<TRecord>['model'] }
  | LocalTableOptions<TRecord>
)
function LocalDetailTable<TRecord extends object>({ records, columns, getRowId, initialState, state, onStateChange, pagination, ...presentation }: Omit<DataTableProps<TRecord>, 'model'> & LocalTableOptions<TRecord>) {
  const model = useDataTable({ records, columns, getRowId, initialState, state, onStateChange })
  return <DataTable {...presentation} model={model}
    pagination={pagination ?? BigInt(model.counts.pageCount) > 1n} />
}

/** Detail collections reuse the ordinary model and renderer, with no remote lifecycle. */
export function DetailTable<TRecord extends object>(props: DetailProps<TRecord>) {
  const maxHeight = props.maxHeight ?? 'min(45dvh, 28rem)'
  return 'model' in props ? <DataTable {...props} maxHeight={maxHeight} /> : <LocalDetailTable {...props} maxHeight={maxHeight} />
}
