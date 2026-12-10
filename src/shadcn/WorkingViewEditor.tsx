import { useMemo } from 'react'
import type { TableDefinition, TableRow, WorkingView } from '../contracts/index.js'
import type { DataColumnDef } from '../core/types.js'
import { useRecordTable } from '../core/useRecordTable.js'
import { applyWorkingLayout, workingLayout } from '../core/workingLayout.js'
import { Input } from '../ui/input.js'
import { ColumnControls } from './ColumnControls.js'
import { ViewFilterEditor } from './TableFilters.js'

const noRows: readonly TableRow[] = []
const getRowId = (row: TableRow) => row.renderId

/** A controlled document form reuses ordinary commands and never starts a remote lifecycle. */
export function WorkingViewEditor({ definition, view, onChange, disabled = false }: {
  definition: TableDefinition; view: WorkingView; onChange: (change: (view: WorkingView) => WorkingView) => void; disabled?: boolean
}) {
  const columns = useMemo<readonly DataColumnDef<TableRow>[]>(() => definition.columns.map(column => ({ id: column.id,
    header: column.title, accessorFn: row => row.values[column.id], enableSorting: definition.capabilities.sorting && column.sortable,
    enableHiding: definition.capabilities.columnVisibility, enablePinning: definition.capabilities.columnPinning, enableResizing: definition.capabilities.columnSizing,
  })), [definition])
  const model = useRecordTable({ records: noRows, columns, getRowId, state: workingLayout(view),
    onCommandStateChange: (next, command) => onChange(current => applyWorkingLayout(current, next, command)) })
  return <fieldset disabled={disabled} className="min-w-0 space-y-4">
    <label className="block">Saved search <Input aria-label="Saved search" value={view.globalSearch} maxLength={definition.limits.searchLength}
      disabled={disabled || !definition.capabilities.filtering} onChange={event => onChange(current => ({ ...current, globalSearch: event.target.value }))} /></label>
    <label className="block">Page size <Input aria-label="Page size" type="number" min={1} max={definition.limits.pageSize} value={view.pageSize}
      onChange={event => { const size = Number(event.target.value); if (Number.isInteger(size) && size >= 1 && size <= definition.limits.pageSize)
        onChange(current => ({ ...current, pageSize: size })) }} /></label>
    <ColumnControls definition={definition} view={view} model={model} onView={onChange} inline disabled={disabled} />
    <section aria-label="View filters"><ViewFilterEditor definition={definition} view={view} onChange={onChange} disabled={disabled} /></section>
  </fieldset>
}
