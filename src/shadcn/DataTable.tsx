import { Fragment, useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactElement, type ReactNode, type RefObject } from 'react'
import { Button } from '../ui/button.js'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Checkbox } from '../ui/checkbox.js'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table.js'
import type { GroupModel, HeaderModel, RowModel, TableModel } from '../core/types.js'
import { RecordRow, type RowMenuContext } from './RecordRow.js'

export interface DataTableSelection<TRecord> {
  checked: boolean | 'indeterminate'
  disabled?: boolean
  isSelected: (record: TRecord) => boolean
  toggleRow: (record: TRecord, selected: boolean) => void
  togglePage: (selected: boolean) => void
  onRowClick?: (record: TRecord, event: MouseEvent<HTMLTableRowElement>) => void
}

export interface DataTableProps<TRecord extends object> {
  model: TableModel<TRecord>
  label: string
  emptyContent?: ReactNode
  maxHeight?: CSSProperties['maxHeight']
  pagination?: boolean
  pageSizeOptions?: readonly number[]
  /** Host counts/status rendered beside the canonical paging controls. */
  paginationSummary?: ReactNode
  disabled?: boolean
  allowColumnReordering?: boolean
  sortDescendingFirst?: boolean
  loading?: boolean
  fill?: boolean
  renderHeader?: (header: HeaderModel, content: ReactElement) => ReactNode
  renderActions?: (record: TRecord) => ReactNode
  onOpenRowDetails?: (record: TRecord, trigger: HTMLElement) => void
  /** Host display facts such as annotations; these utility cells are never saved as data columns. */
  rowColumns?: readonly { id: string; title: string; width?: number; render: (record: TRecord) => ReactNode }[]
  renderRowDetails?: (record: TRecord, expanded: boolean) => ReactNode
  renderRowBadge?: (record: TRecord) => ReactNode
  isRowDetailsDisabled?: (record: TRecord) => boolean
  renderRowMenu?: (record: TRecord, context: RowMenuContext) => ReactNode
  rowMenuColumn?: boolean
  rowPresentation?: (record: TRecord) => { className?: string; style?: CSSProperties }
  selection?: DataTableSelection<TRecord>
  /** Supplies per-leaf operation state around the same renderer, without another row engine. */
  renderGroupPage?: (group: GroupModel, render: (selection?: DataTableSelection<TRecord>, controls?: ReactNode) => ReactNode) => ReactNode
}
function ResizeHandle({ header, disabled, setWidth, table, variable, scope }: {
  header: HeaderModel; disabled: boolean; setWidth: (width: number) => void
  table: RefObject<HTMLTableElement | null>; variable: string; scope: object
}) {
  const gesture = useRef<{ x: number; width: number; next: number; pointer: number; direction: number } | null>(null)
  const handle = useRef<HTMLDivElement>(null)
  const cancel = useCallback(() => {
    const current = gesture.current, element = handle.current
    gesture.current = null
    table.current?.style.removeProperty(variable)
    element?.setAttribute('aria-valuenow', String(header.width))
    element?.removeAttribute('data-resizing')
    if (current && element?.hasPointerCapture(current.pointer)) element.releasePointerCapture(current.pointer)
  }, [table, variable, header.width])
  useLayoutEffect(() => { cancel(); return cancel }, [cancel, disabled, scope])
  return <div ref={handle} role="separator" aria-label={`Resize ${header.title} column`} aria-orientation="vertical"
    aria-valuenow={header.width} aria-valuemin={header.minWidth} aria-valuemax={header.maxWidth} aria-disabled={disabled} tabIndex={disabled ? -1 : 0}
    className="workbench-resize-handle z-10 select-none focus-visible:outline-2 focus-visible:-outline-offset-2"
    draggable={false} onDragStart={event => { event.preventDefault(); event.stopPropagation() }}
    style={{ position: 'absolute', insetInlineEnd: 0, top: 0, bottom: 0, width: 8, cursor: 'col-resize', touchAction: 'none' }}
    onPointerDown={event => {
      if (disabled || event.button !== 0 || gesture.current) return
      event.preventDefault(); event.stopPropagation()
      event.currentTarget.focus()
      gesture.current = { x: event.clientX, width: header.width, next: header.width, pointer: event.pointerId,
        direction: getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1 }
      event.currentTarget.setAttribute('data-resizing', '')
      event.currentTarget.setPointerCapture(event.pointerId)
    }}
    onPointerMove={event => {
      const start = gesture.current
      if (disabled || start?.pointer !== event.pointerId) return
      start.next = Math.max(header.minWidth, Math.min(header.maxWidth, Math.round(start.width + (event.clientX - start.x) * start.direction)))
      table.current?.style.setProperty(variable, `${start.next}px`)
      event.currentTarget.setAttribute('aria-valuenow', String(start.next))
    }}
    onPointerUp={event => {
      const current = gesture.current
      if (!current || current.pointer !== event.pointerId) return
      cancel()
      if (!disabled && current.next !== header.width) setWidth(current.next)
    }}
    onLostPointerCapture={event => { if (gesture.current?.pointer === event.pointerId) cancel() }}
    onPointerCancel={event => { if (gesture.current?.pointer === event.pointerId) cancel() }}
    onKeyDown={event => {
      if (event.key === 'Escape' && gesture.current) { event.preventDefault(); event.stopPropagation(); cancel(); return }
      if (disabled || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      event.preventDefault(); event.stopPropagation()
      const direction = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1
      setWidth(event.key === 'Home' ? header.minWidth : event.key === 'End' ? header.maxWidth : header.width + (event.key === 'ArrowLeft' ? -10 : 10) * direction)
    }} />
}
function cellStyle(header: HeaderModel, leading = 0, trailing = 0, dimension?: { width: string; offset: string }): CSSProperties {
  const width = dimension?.width ?? header.width
  return { width, minWidth: width, maxWidth: width, boxSizing: 'border-box',
    ...(header.pin ? { position: 'sticky', background: 'var(--workbench-pinned-background, inherit)',
      ...(header.pin === 'left' ? { insetInlineStart: dimension?.offset ?? header.pinOffset + leading } : { insetInlineEnd: dimension?.offset ?? header.pinOffset + trailing }) } : {}) }
}

/** Renderer-only scrolling and focus; all table state changes go through model commands. */
export function DataTable<TRecord extends object>({ model, label, emptyContent = 'No records.',
  maxHeight = 'var(--table-max-height, min(68dvh, 52rem))', pagination = true, pageSizeOptions, paginationSummary,
  disabled = false, allowColumnReordering = true, sortDescendingFirst = false, loading = false, fill = false, renderHeader, renderActions, rowColumns = [], rowPresentation, selection, renderGroupPage,
  renderRowDetails, renderRowBadge, isRowDetailsDisabled, renderRowMenu, rowMenuColumn = true, onOpenRowDetails }: DataTableProps<TRecord>) {
  const { pageIndex, pageSize } = model.state.pagination
  const leftEdge = model.headers.filter(header => header.pin === 'left').at(-1)?.id
  const rightEdge = model.headers.find(header => header.pin === 'right')?.id
  const tableElement = useRef<HTMLTableElement>(null)
  const dragged = useRef<{ id: string; pin: HeaderModel['pin']; scope: object } | null>(null)
  useLayoutEffect(() => { dragged.current = null }, [model.state, allowColumnReordering, disabled])
  const hasLeadingDetails = Boolean(renderRowDetails || renderRowBadge)
  const selectionWidth = selection ? hasLeadingDetails ? 104 : 40 : 0, detailsWidth = hasLeadingDetails && !selection ? 72 : 0
  const menuColumn = Boolean(renderRowMenu && rowMenuColumn), menuWidth = menuColumn ? 40 : 0, actionWidth = renderActions ? 120 : 0
  const inspectWidth = onOpenRowDetails ? 40 : 0
  const leading = selectionWidth + detailsWidth, trailing = actionWidth + menuWidth + inspectWidth
  const noColumns = !model.headers.length && !rowColumns.length && !leading && !trailing
  const initialLoading = loading && (noColumns || !(model.tree?.length || model.rows.length))
  const [loadingRowCount, setLoadingRowCount] = useState(5)
  useLayoutEffect(() => {
    const table = tableElement.current, viewport = table?.parentElement, body = table?.tBodies[0]
    if (!loading || !fill || !table || !viewport || !body) return
    const measure = () => {
      const rows = Array.from(body.rows)
      const placeholder = rows.find(row => row.classList.contains('workbench-row-skeleton'))
      const rowHeight = placeholder?.getBoundingClientRect().height ||
        2.5 * (parseFloat(getComputedStyle(table.ownerDocument.documentElement).fontSize) || 16)
      const retainedHeight = rows.reduce((height, row) => row.classList.contains('workbench-row-skeleton')
        ? height : height + row.getBoundingClientRect().height, 0)
      const availableHeight = viewport.clientHeight - (table.tHead?.getBoundingClientRect().height ?? 0) - retainedHeight
      setLoadingRowCount(Math.max(initialLoading ? 1 : 0, Math.ceil(availableHeight / rowHeight)))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    observer.observe(body)
    if (table.tHead) observer.observe(table.tHead)
    return () => observer.disconnect()
  }, [fill, initialLoading, loading])
  const skeletonCount = loading ? fill ? loadingRowCount : initialLoading ? Math.min(5, pageSize) : 0 : 0
  const utilityWidth = noColumns ? 160 : leading + trailing + rowColumns.reduce((total, column) => total + (column.width ?? 160), 0)
  const dimensions = useMemo(() => {
    const variables = model.headers.map((header, index) => ({ name: `--workbench-column-${index}`, header }))
    const width = (item: typeof variables[number]) => `var(${item.name}, ${item.header.width}px)`
    const sum = (items: typeof variables, base: number) => `calc(${[`${base}px`, ...items.map(width)].join(' + ')})`
    const columns = new Map(variables.map(item => [item.header.id, { variable: item.name, width: width(item), offset: '0px' }]))
    const offsets: Record<string, string> = {}
    for (const side of ['left', 'right'] as const) {
      let offset = `${side === 'left' ? leading : trailing}px`
      const ordered = side === 'left' ? variables : [...variables].reverse()
      for (const [index, item] of ordered.entries()) {
        if (item.header.pin !== side) continue
        const variable = `--workbench-${side}-${index}`
        offsets[variable] = offset
        columns.get(item.header.id)!.offset = `var(${variable})`
        offset = `calc(var(${variable}) + ${width(item)})`
      }
    }
    return { total: sum(variables, utilityWidth), columns, offsets: offsets as CSSProperties }
  }, [model.headers, leading, trailing, utilityWidth])
  const controlStyle = (side: 'left' | 'right', width: number, offset = 0): CSSProperties => ({ width, minWidth: width, maxWidth: width,
    boxSizing: 'border-box', position: 'sticky', background: 'var(--workbench-pinned-background, inherit)', ...(side === 'left' ? { insetInlineStart: offset } : { insetInlineEnd: offset }) })
  const span = Math.max(1, model.headers.length + rowColumns.length + (selection || hasLeadingDetails ? 1 : 0) + (renderActions ? 1 : 0) + (menuColumn ? 1 : 0) + (onOpenRowDetails ? 1 : 0))
  const renderRows = (rows: readonly RowModel<TRecord>[], pageSelection = selection) => rows.map(row => <RecordRow key={row.id} id={row.id}
    span={span} disabled={disabled} detailsDisabled={isRowDetailsDisabled?.(row.original) ?? false} menuColumn={menuColumn}
    presentation={rowPresentation?.(row.original)} selected={pageSelection ? pageSelection.isSelected(row.original) : undefined}
    onClick={pageSelection?.onRowClick ? event => {
      if (!disabled && !(event.target as HTMLElement).closest('a,button,input,select,textarea,[role="checkbox"],[contenteditable="true"]')) pageSelection.onRowClick?.(row.original, event)
    } : undefined}
    details={renderRowDetails ? expanded => renderRowDetails(row.original, expanded) : undefined}
    onInspect={onOpenRowDetails ? trigger => onOpenRowDetails(row.original, trigger) : undefined}
    badge={renderRowBadge?.(row.original)} menu={renderRowMenu ? context => renderRowMenu(row.original, context) : undefined}
    renderCells={controls => <>
    {selection && <TableCell style={{ ...controlStyle('left', selectionWidth), zIndex: 2 }}>{controls.anchor}
      <div className="flex flex-wrap items-center gap-1">{controls.details}
      <Checkbox aria-label={`Select row ${row.id}`} checked={pageSelection?.isSelected(row.original) ?? false} disabled={disabled || !pageSelection || pageSelection.disabled}
        onClick={event => event.stopPropagation()} onCheckedChange={checked => pageSelection?.toggleRow(row.original, checked === true)} />
      {controls.badge}</div>
    </TableCell>}
    {hasLeadingDetails && !selection && <TableCell style={{ ...controlStyle('left', detailsWidth), zIndex: 2 }}>{controls.anchor}<div className="flex flex-wrap items-center gap-0.5">{controls.details}{controls.badge}</div></TableCell>}
    {row.cells.map((cell, index) => <TableCell key={cell.id} style={{ ...cellStyle(cell, leading, trailing, dimensions.columns.get(cell.columnId)), verticalAlign: 'top', whiteSpace: 'normal', zIndex: cell.pin ? 1 : undefined }}>{!selection && !hasLeadingDetails && index === 0 && controls.anchor}{cell.content}</TableCell>)}
    {rowColumns.map(column => <TableCell key={column.id} style={{ width: column.width ?? 160, minWidth: column.width ?? 160, whiteSpace: 'normal' }}>{column.render(row.original)}</TableCell>)}
    {renderActions && <TableCell style={{ ...controlStyle('right', actionWidth, menuWidth + inspectWidth), zIndex: 2 }} onClick={event => event.stopPropagation()}>{renderActions(row.original)}</TableCell>}
    {menuColumn && <TableCell style={{ ...controlStyle('right', menuWidth, inspectWidth), zIndex: 2 }}>{controls.menu}</TableCell>}
    {onOpenRowDetails && <TableCell style={{ ...controlStyle('right', inspectWidth), zIndex: 2 }}>
      {!model.headers.length && !selection && !hasLeadingDetails ? controls.anchor : null}{controls.inspect}
    </TableCell>}
    </>} />)
  const byId = new Map(model.rows.map(row => [row.id, row]))
  const renderGroups = (groups: readonly GroupModel[], level = 0): ReactNode => groups.map(group => <Fragment key={group.id}>
    <TableRow><TableCell colSpan={span}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem', paddingInlineStart: level * 24 }}>
        <Button type="button" variant="ghost" size="sm" disabled={disabled} aria-expanded={group.expanded}
          aria-label={`${group.expanded ? 'Collapse' : 'Expand'} ${group.label}`} onClick={group.toggle}>{group.expanded ? '−' : '+'} {group.label}</Button>
        <span>{group.matchingCount} matching rows</span>
        {!!group.aggregates.length && <span aria-label="Group summaries">{group.aggregates.map(item => `${item.label}: ${item.value}`).join(' · ')}</span>}
      </div>
    </TableCell></TableRow>
    {group.expanded && <>
      {group.phase === 'loading' && <TableRow><TableCell colSpan={span}><span role="status">Loading group…</span></TableCell></TableRow>}
      {group.phase === 'error' && <TableRow><TableCell colSpan={span}><span role="alert">{group.error}</span> <Button type="button" variant="outline" size="sm" onClick={group.retry}>Retry group</Button></TableCell></TableRow>}
      {group.phase === 'ready' && (group.pagingUnit === 'groups' ? renderGroups(group.children, level + 1) : (() => {
        const render = (pageSelection?: DataTableSelection<TRecord>, controls?: ReactNode) => <>
          {controls && <TableRow><TableCell colSpan={span}>{controls}</TableCell></TableRow>}
          {renderRows(group.rowIds.flatMap(id => byId.get(id) ?? []), pageSelection)}
        </>
        return renderGroupPage ? renderGroupPage(group, render) : render(selection)
      })())}
      {group.phase === 'ready' && BigInt(group.pageCount) > 1n && <TableRow><TableCell colSpan={span}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem', paddingInlineStart: (level + 1) * 24 }}>
          <span>{group.pagingUnit === 'groups' ? 'Group' : 'Row'} page {group.pageIndex + 1} of {group.pageCount}</span>
          <Button type="button" variant="outline" size="sm" disabled={disabled || !group.pageIndex} onClick={() => group.setPage(group.pageIndex - 1)}>Previous {group.pagingUnit === 'groups' ? 'group' : 'row'} page</Button>
          <Button type="button" variant="outline" size="sm" disabled={disabled || BigInt(group.pageIndex + 1) >= BigInt(group.pageCount)} onClick={() => group.setPage(group.pageIndex + 1)}>Next {group.pagingUnit === 'groups' ? 'group' : 'row'} page</Button>
        </div>
      </TableCell></TableRow>}
    </>}
  </Fragment>)
  return <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', minWidth: 0, minHeight: 0, containerType: 'inline-size', ...(fill ? { flex: '1 1 auto' } : {}) }}>
    <Table ref={tableElement} className="workbench-table" aria-label={label} aria-busy={loading} style={{ ...dimensions.offsets, borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', width: dimensions.total }}
      containerProps={{ role: 'region', tabIndex: 0, 'aria-label': `${label} scroll area`,
        style: { maxHeight, overflow: 'auto', containerType: 'inline-size', border: '1px solid var(--border)', borderRadius: 'var(--radius-md, 0.5rem)',
          overscrollBehaviorX: 'contain', overscrollBehaviorY: 'auto', scrollbarGutter: 'stable', ...(fill ? { flex: '1 1 auto', minHeight: 0, height: 0 } : {}) } }}>
      <TableHeader style={{ position: 'sticky', top: 0, zIndex: 3, background: 'var(--workbench-header-background, var(--code-bg))' }}>
        <TableRow>{noColumns && <TableHead scope="col">Records</TableHead>}{selection && <TableHead scope="col" style={{ ...controlStyle('left', selectionWidth), zIndex: 3, background: 'var(--workbench-header-pinned-background, var(--code-bg))' }}>
          <Checkbox aria-label="Select current page" checked={selection.checked} disabled={disabled || selection.disabled}
            onCheckedChange={checked => selection.togglePage(checked === true)} />
        </TableHead>}{hasLeadingDetails && !selection && <TableHead scope="col" aria-label="Row information" style={{ ...controlStyle('left', detailsWidth), zIndex: 3, background: 'var(--workbench-header-pinned-background, var(--code-bg))' }} />}{model.headers.map(header => {
          const priority = model.state.sorting.findIndex(sort => sort.id === header.id)
          const content = header.canSort ? <Button type="button" variant="ghost" aria-label={`Sort by ${header.title}`} disabled={disabled}
            data-workbench-sort="" draggable={allowColumnReordering && !disabled}
            style={{ paddingInline: 0, minWidth: 0, maxWidth: '100%' }} onClick={event => model.commands.toggleSort(header.id, { multiple: event.shiftKey, descendingFirst: sortDescendingFirst })}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{header.title}</span>
            {header.direction && <span aria-hidden="true">{header.direction === 'asc' ? '↑' : '↓'}</span>}
            {priority >= 0 && model.state.sorting.length > 1 && <span aria-label={`Sort priority ${priority + 1}`} className="text-xs">{priority + 1}</span>}
          </Button> : <span>{header.title}</span>
          return <TableHead key={header.id} scope="col" aria-label={header.title}
          data-pin-edge={header.id === leftEdge ? 'end' : header.id === rightEdge ? 'start' : undefined}
          draggable={allowColumnReordering && !disabled}
          onDragStart={event => {
            if (!allowColumnReordering || disabled || (event.target as HTMLElement).closest('[role="separator"],input,select,textarea,button:not([data-workbench-sort])')) {
              event.preventDefault(); return
            }
            dragged.current = { id: header.id, pin: header.pin, scope: model.state }
            event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', header.id)
          }}
          onDragOver={event => {
            if (!dragged.current || disabled || !allowColumnReordering || dragged.current.pin !== header.pin) return
            event.preventDefault(); event.dataTransfer.dropEffect = 'move'
            const scroll = tableElement.current?.parentElement
            if (scroll) {
              const bounds = scroll.getBoundingClientRect()
              if (event.clientX < bounds.left + 32) scroll.scrollLeft -= 20
              if (event.clientX > bounds.right - 32) scroll.scrollLeft += 20
            }
          }}
          onDragEnd={() => { dragged.current = null }}
          onKeyDown={event => { if (event.key === 'Escape') dragged.current = null }}
          onDrop={event => {
            const source = dragged.current; dragged.current = null
            if (!source || source.id === header.id || disabled || !allowColumnReordering || source.pin !== header.pin || source.scope !== model.state) return
            event.preventDefault(); event.stopPropagation()
            const bounds = event.currentTarget.getBoundingClientRect()
            const after = getComputedStyle(event.currentTarget).direction === 'rtl' ? event.clientX < bounds.left + bounds.width / 2 : event.clientX >= bounds.left + bounds.width / 2
            const order = model.state.columnOrder.filter(id => id !== source.id), target = order.indexOf(header.id)
            if (target < 0) return
            order.splice(target + (after ? 1 : 0), 0, source.id); model.commands.setColumnOrder(order)
          }}
          style={{ ...cellStyle(header, leading, trailing, dimensions.columns.get(header.id)), position: header.pin ? 'sticky' : 'relative', zIndex: header.pin ? 2 : 1, background: header.pin ? 'var(--workbench-header-pinned-background, var(--code-bg))' : 'var(--workbench-header-cell-background, transparent)' }}
          aria-sort={header.direction === 'asc' ? 'ascending' : header.direction === 'desc' ? 'descending' : 'none'}>
          <div style={{ minWidth: 0, paddingInlineEnd: header.canResize ? 8 : 0 }}>{renderHeader ? renderHeader(header, content) : content}</div>
          {header.canResize && <ResizeHandle header={header} disabled={disabled} table={tableElement}
            variable={dimensions.columns.get(header.id)!.variable} scope={model.state} setWidth={width => model.commands.setColumnWidth(header.id, width)} />}
        </TableHead> })}{rowColumns.map(column => <TableHead key={column.id} scope="col" style={{ width: column.width ?? 160, minWidth: column.width ?? 160, background: 'var(--workbench-header-cell-background, var(--code-bg))' }}>{column.title}</TableHead>)}
        {renderActions && <TableHead scope="col" style={{ ...controlStyle('right', actionWidth, menuWidth + inspectWidth), zIndex: 3, background: 'var(--workbench-header-pinned-background, var(--code-bg))' }}>Actions</TableHead>}
        {menuColumn && <TableHead scope="col" aria-label="Row menu" style={{ ...controlStyle('right', menuWidth, inspectWidth), zIndex: 3, background: 'var(--workbench-header-pinned-background, var(--code-bg))' }} />}
        {onOpenRowDetails && <TableHead scope="col" aria-label="Row inspection" style={{ ...controlStyle('right', inspectWidth), zIndex: 3, background: 'var(--workbench-header-pinned-background, var(--code-bg))' }} />}</TableRow>
      </TableHeader>
      <TableBody inert={disabled || loading || undefined} className={loading ? 'workbench-rows-updating' : undefined}>
        {!noColumns && (model.tree ? renderGroups(model.tree) : renderRows(model.rows))}
        {Array.from({ length: skeletonCount }, (_, index) =>
          <TableRow key={index} aria-hidden="true" className="workbench-row-skeleton"><TableCell colSpan={span}>&nbsp;</TableCell></TableRow>)}
        {(noColumns || !(model.tree?.length || model.rows.length)) && !loading && <TableRow><TableCell colSpan={span}>
        <div style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', maxWidth: 'calc(100cqw - 2 * var(--table-cell-padding, 0.5rem))' }}>{noColumns ? 'No columns are visible.' : emptyContent}</div>
      </TableCell></TableRow>}</TableBody>
    </Table>
    {pagination && <div aria-label={`${label} paging`} className="workbench-pagination">
      <div className="workbench-pagination-summary">{paginationSummary ?? <span>{model.counts.total} records</span>}
        {model.counts.groups !== undefined && <span>{model.counts.groups} groups</span>}
      </div>
      <span role="status" aria-label={`${label} paging status`} aria-live="polite" className="sr-only">{model.counts.groups === undefined ? `Page ${pageIndex + 1} of ${model.counts.pageCount} · ${model.counts.total} records` : `${model.counts.groups} groups · Page ${pageIndex + 1} of ${model.counts.pageCount} · ${model.counts.total} records`}</span>
      <div className="workbench-pagination-controls">
      <label className="workbench-page-size"><span className="workbench-page-size-caption">Rows per page</span><span className="workbench-page-size-short" aria-hidden="true">Rows</span>
        <select aria-label="Rows per page" value={pageSize} disabled={disabled} onChange={event => model.commands.setPageSize(Number(event.target.value))}>
          {[...new Set([...(pageSizeOptions ?? [10, 25, 50, 100]), pageSize])].sort((a, b) => a - b).map(size => <option key={size} value={size}>{size}</option>)}
        </select>
      </label>
      <div className="workbench-page-navigation">
        <Button type="button" variant="outline" size="icon" aria-label="Previous page" disabled={disabled || pageIndex === 0} onClick={() => model.commands.setPage(pageIndex - 1)}><ChevronLeft aria-hidden="true" /></Button>
        <span aria-hidden="true">Page {pageIndex + 1} of {model.counts.pageCount}</span>
        <Button type="button" variant="outline" size="icon" aria-label="Next page" disabled={disabled || BigInt(pageIndex + 1) >= BigInt(model.counts.pageCount)} onClick={() => model.commands.setPage(pageIndex + 1)}><ChevronRight aria-hidden="true" /></Button>
      </div></div>
    </div>}
  </div>
}
