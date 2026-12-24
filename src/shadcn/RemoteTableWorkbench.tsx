import { useEffect, useMemo, type ReactNode, type CSSProperties } from 'react'
import { hashKey, useQueryClient } from '@tanstack/react-query'
import type { TableRow, WorkingView } from '../contracts/index.js'
import {
  createHttpTableTransport,
  RemoteTableController,
  useRemoteTable,
  type RemotePresentation,
  type RemoteTableOptions,
  type RemoteTransport,
} from '../remote/index.js'
import type { DataTableSelection } from './DataTable.js'
import { TableWorkbench } from './TableWorkbench.js'
import { ColumnFilter } from './ColumnFilter.js'
import { ColumnControls } from './ColumnControls.js'
import { TableFilters, TableSearch } from './TableFilters.js'

export type WorkbenchContext = ReturnType<typeof useRemoteTable>
export interface RemoteTableWorkbenchProps
  extends
    RemotePresentation,
    Pick<RemoteTableOptions, 'identity' | 'workingState' | 'getRecordKey' | 'getFieldPolicy'> {
  source: string | RemoteTransport
  maxHeight?: CSSProperties['maxHeight']
  disabled?: boolean
  renderToolbar?: (table: WorkbenchContext, controls: ReactNode) => ReactNode
  renderActions?: (row: TableRow, table: WorkbenchContext) => ReactNode
  selection?: (table: WorkbenchContext) => DataTableSelection<TableRow> | undefined
  renderPanel?: (table: WorkbenchContext) => ReactNode
  onOpenRowDetails?: (row: TableRow, trigger: HTMLElement, table: WorkbenchContext) => void
}

/** Owns a remote connection. Keep custom transports and working-state adapters stable. */
export function RemoteTableWorkbench(props: RemoteTableWorkbenchProps) {
  const { source, identity, workingState, getRecordKey, getFieldPolicy, formatCell, disabled } = props
  const client = useQueryClient()
  const controller = useMemo(
    () =>
      new RemoteTableController({
        client,
        identity,
        workingState,
        getRecordKey,
        getFieldPolicy,
        transport: typeof source === 'string' ? createHttpTableTransport(source) : source,
      }),
    [client, source, hashKey([identity]), workingState],
  )
  useEffect(() => {
    void controller.load()
    return () => controller.disconnect()
  }, [controller])

  const table = useRemoteTable(controller, { formatCell })
  const { snapshot, model } = table
  const { bootstrap, view, phase, error } = snapshot
  const retry = error && (
    <div role="alert">
      {error.message}{' '}
      <button type="button" onClick={() => void controller.refresh()}>
        {phase === 'denied' ? 'Reconnect' : 'Retry'}
      </button>
    </div>
  )
  if (!bootstrap || !view) return retry || <p role="status">Loading table…</p>
  const { definition } = bootstrap
  const { capabilities, columns, limits } = definition
  const change = (update: (current: WorkingView) => WorkingView) => {
    void controller.setWorkingView(update)
  }
  const controls = (
    <div className="workbench-controls">
      {capabilities.filtering && columns.some((column) => column.searchable) && (
        <TableSearch
          compact
          placeholder="Search records…"
          value={view.globalSearch}
          disabled={disabled}
          onChange={(globalSearch) => change((v) => ({ ...v, globalSearch }))}
          maxLength={limits.searchLength}
          draftOwner={controller}
        />
      )}
      {capabilities.filtering && columns.some((column) => column.filterOperators.length) && (
        <TableFilters
          definition={definition}
          view={view}
          disabled={disabled}
          onChange={change}
          onClear={() => void controller.clearFilters()}
        />
      )}
      <ColumnControls definition={definition} view={view} model={model} disabled={disabled} onView={change} />
    </div>
  )
  return (
    <TableWorkbench
      model={model}
      label={definition.title}
      maxHeight={props.maxHeight}
      loading={phase === 'loading' || phase === 'bootstrapping'}
      disabled={disabled}
      allowColumnReordering={capabilities.columnReordering}
      pageSizeOptions={[10, 25, 50, 100].filter((size) => size <= limits.pageSize)}
      selection={capabilities.selection ? props.selection?.(table) : undefined}
      renderActions={props.renderActions && ((row) => props.renderActions!(row, table))}
      onOpenRowDetails={props.onOpenRowDetails && ((row, trigger) => props.onOpenRowDetails!(row, trigger, table))}
      renderHeader={(header, content) => {
        const column = columns.find((c) => c.id === header.id)
        return (
          <div className="flex items-center gap-1">
            {content}
            {column && !disabled && (
              <ColumnFilter
                controller={controller}
                definition={definition}
                column={column}
                title={header.title}
                view={view}
                onChange={change}
                compact
              />
            )}
          </div>
        )
      }}
      emptyContent={
        <>
          No matching records.{' '}
          {capabilities.filtering && (
            <button type="button" onClick={() => void controller.clearFilters()}>
              Clear filters
            </button>
          )}
        </>
      }
      regions={{
        toolbar: (
          <>
            {props.renderToolbar ? props.renderToolbar(table, controls) : controls}
            {bootstrap.notices.map((notice, index) => (
              <p role="status" key={index}>
                {notice.message}
              </p>
            ))}
            {retry}
          </>
        ),
        panel: props.renderPanel?.(table),
      }}
    />
  )
}
