import { useId, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { Button } from '../ui/button.js'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/dropdown-menu.js'
import { TableCell, TableRow } from '../ui/table.js'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip.js'
import { PanelRightOpen } from 'lucide-react'

export type RecordRowControls = { details: ReactNode; inspect: ReactNode; badge: ReactNode; menu: ReactNode; anchor: ReactNode }
export type RowMenuContext = { close: () => void; openPanel: (action: (trigger: HTMLElement) => void) => void }

/** Transient leaf presentation only. Records, authorization and annotation drafts belong to the host/model. */
export function RecordRow({ id: rowId, span, disabled, detailsDisabled, menuColumn, selected, presentation,
  onClick, renderCells, details, badge, menu, onInspect }: {
  id: string; span: number; disabled: boolean; detailsDisabled: boolean; menuColumn: boolean; selected?: boolean
  presentation?: { className?: string; style?: CSSProperties }
  onClick?: (event: MouseEvent<HTMLTableRowElement>) => void
  renderCells: (controls: RecordRowControls) => ReactNode
  details?: (expanded: boolean) => ReactNode; badge?: ReactNode; menu?: (context: RowMenuContext) => ReactNode
  onInspect?: (trigger: HTMLElement) => void
}) {
  const id = useId(), [expanded, setExpanded] = useState(false), [visited, setVisited] = useState(false)
  const [open, setOpen] = useState(false), [point, setPoint] = useState<{ x: number; y: number } | null>(null)
  const trigger = useRef<HTMLButtonElement>(null), inspect = useRef<HTMLButtonElement>(null), row = useRef<HTMLTableRowElement>(null)
  const panelOpening = useRef(false)
  const hasMenu = Boolean(menu || onInspect)
  const painted = Boolean(presentation?.style?.background || presentation?.style?.backgroundColor)
  if (disabled && open) { setOpen(false); setPoint(null) }
  const close = () => { setOpen(false); setPoint(null) }
  const openMenu = (position: typeof point) => {
    if (disabled || !hasMenu) return
    const bounds = row.current?.cells[0]?.getBoundingClientRect()
    setPoint(position ?? (!menuColumn && bounds ? { x: bounds.left, y: bounds.bottom } : null)); setOpen(true)
  }
  const menuButton = <Button ref={trigger} type="button" size="icon" variant="ghost" className="size-8"
    aria-label={`Row menu ${rowId}`} aria-haspopup="menu" aria-expanded={open} disabled={disabled}
    onClick={event => { event.stopPropagation(); if (point) openMenu(null) }}>…</Button>
  const controls: RecordRowControls = {
    inspect: onInspect && <TooltipProvider delayDuration={350}><Tooltip>
      <TooltipTrigger asChild><Button ref={inspect} type="button" variant="ghost" size="icon" className="size-8" disabled={disabled}
        aria-label="Open row details" onClick={event => { event.stopPropagation(); onInspect(event.currentTarget) }}>
        <PanelRightOpen aria-hidden="true" />
      </Button></TooltipTrigger><TooltipContent>Open row details</TooltipContent>
    </Tooltip></TooltipProvider>,
    details: details ? <Button type="button" size="icon" variant="ghost" className="size-8" disabled={disabled || detailsDisabled}
        aria-label={`${expanded ? 'Collapse' : 'Expand'} details ${rowId}`} aria-expanded={expanded} aria-controls={visited ? id : undefined}
        onClick={event => { event.stopPropagation(); setVisited(true); setExpanded(value => !value) }}>{expanded ? '⌄' : '›'}</Button> : null,
    badge,
    menu: menu && menuColumn ? point ? menuButton : <DropdownMenuTrigger asChild>{menuButton}</DropdownMenuTrigger> : null,
    anchor: hasMenu && (!menu || !menuColumn || point) ? <DropdownMenuTrigger asChild>
      <span aria-hidden="true" style={{ position: 'fixed', left: point?.x ?? 0, top: point?.y ?? 0, width: 1, height: 1 }} />
    </DropdownMenuTrigger> : null,
  }
  return <DropdownMenu modal={false} open={open && !disabled} onOpenChange={value => value ? setOpen(true) : close()}>
    <TableRow ref={row} data-row-id={rowId} data-workbench-painted={painted || undefined} {...presentation} tabIndex={hasMenu ? 0 : undefined} aria-selected={selected}
      data-state={selected ? 'selected' : undefined} onClick={onClick}
      onContextMenu={hasMenu ? event => { event.preventDefault(); event.stopPropagation(); openMenu({ x: event.clientX, y: event.clientY }) } : undefined}
      onKeyDown={hasMenu ? event => { if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
        event.preventDefault(); event.stopPropagation(); openMenu(null)
      } } : undefined}>{renderCells(controls)}</TableRow>
    {details && visited && <TableRow hidden={!expanded} className="hover:bg-transparent"><TableCell colSpan={span} className="whitespace-normal p-0 align-top">
      <div id={id} role="region" aria-label={`Row details ${rowId}`} className="min-w-0 p-3">{details(expanded && !disabled)}</div>
    </TableCell></TableRow>}
    {hasMenu && <DropdownMenuContent aria-label={`Row options ${rowId}`} align="start" onClick={event => event.stopPropagation()}
      onCloseAutoFocus={event => {
        event.preventDefault()
        if (!panelOpening.current) (trigger.current ?? row.current)?.focus({ preventScroll: true })
        panelOpening.current = false
      }}>
      {onInspect && <DropdownMenuItem onSelect={() => {
        const target = inspect.current ?? row.current
        if (target) { panelOpening.current = true; onInspect(target) }
      }}>Open row details</DropdownMenuItem>}
      {menu?.({ close, openPanel: action => {
        const target = inspect.current ?? trigger.current ?? row.current
        if (target) { panelOpening.current = true; action(target) }
      } })}
    </DropdownMenuContent>}
  </DropdownMenu>
}
