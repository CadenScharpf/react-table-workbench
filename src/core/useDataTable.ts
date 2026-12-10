import type { LocalTableOptions, TableModel } from './types.js'
import { useRecordTable } from './useRecordTable.js'

/** Local records retain their native values; this hook initializes no transport or persistence workflow. */
export function useDataTable<TRecord extends object>(options: LocalTableOptions<TRecord>): TableModel<TRecord> {
  return useRecordTable(options)
}
