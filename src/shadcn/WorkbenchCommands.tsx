import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Button } from '../ui/button.js'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuTrigger } from '../ui/dropdown-menu.js'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip.js'

interface CommandAction {
  readonly id: string
  readonly label: string
  readonly icon?: ReactNode
  readonly disabled?: boolean
  readonly invoke: (opener: HTMLElement) => void
}

/** The same action can appear as a toolbar button or an explicitly labeled menu item. */
export type WorkbenchCommand = (CommandAction | Omit<CommandAction, 'invoke'> & { readonly menu: readonly CommandAction[] }) & {
  readonly priority: number
  readonly placement?: 'start' | 'end'
  readonly primary?: boolean
  readonly destructive?: boolean
  readonly iconOnly?: boolean
  readonly displayLabel?: string
  readonly description?: string
  readonly tooltip?: string
  readonly active?: boolean
  readonly expanded?: boolean
  readonly busy?: boolean
  readonly buttonRef?: RefObject<HTMLButtonElement | null>
}

export function WorkbenchCommands({ fixed, commands, moreIcon, overflowButtonRef }: {
  fixed?: ReactNode; commands: readonly WorkbenchCommand[]; moreIcon: ReactNode
  overflowButtonRef?: RefObject<HTMLButtonElement | null>
}) {
  const bar = useRef<HTMLDivElement>(null), fixedItems = useRef<HTMLDivElement>(null)
  const measurements = useRef<HTMLDivElement>(null), localOverflowTrigger = useRef<HTMLButtonElement>(null)
  const overflowTrigger = overflowButtonRef ?? localOverflowTrigger
  const [visible, setVisible] = useState<readonly string[]>()

  useLayoutEffect(() => {
    if (!bar.current || !fixedItems.current || !measurements.current || typeof ResizeObserver === 'undefined') return
    const row = bar.current, pinned = fixedItems.current, probes = measurements.current
    const measure = () => {
      const widths = new Map(Array.from(probes.children).map(element => [element.getAttribute('data-command-measure'), element.getBoundingClientRect().width]))
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0
      const budget = Math.max(0, row.clientWidth - pinned.scrollWidth - (pinned.scrollWidth ? gap : 0))
      const size = (command: WorkbenchCommand) => (widths.get(command.id) ?? 0) + gap
      const order = [...commands].sort((left, right) => left.priority - right.priority)
      let remaining = budget - (widths.get('overflow') ?? 0) - gap
      const next = order.reduce((ids, command) => {
        const width = size(command)
        if (width <= remaining) { ids.push(command.id); remaining -= width }
        return ids
      }, [] as string[])
      const fitted = commands.reduce((total, item) => total + size(item), -gap) <= budget ? commands.map(item => item.id) : next
      setVisible(previous => previous?.length === fitted.length && previous.every((id, index) => fitted[index] === id) ? previous : fitted)
    }
    const observer = new ResizeObserver(measure)
    for (const element of [row, pinned, probes]) observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [commands])

  const overflow = visible ? commands.filter(command => !visible.includes(command.id)) : []
  const direct = visible ? commands.filter(command => visible.includes(command.id)) : commands
  const start = direct.filter(command => command.placement !== 'end')
  const end = direct.filter(command => command.placement === 'end')
  const alignOverflowEnd = end.length === 0 && overflow.some(command => command.placement === 'end')
  return <TooltipProvider delayDuration={350}>
    <div ref={bar} role="toolbar" aria-label="Table actions" className="workbench-command-row">
      <div ref={fixedItems} className="workbench-command-fixed">{fixed}</div>
      {start.map(command => <CommandButton key={command.id} command={command} />)}
      {end.map((command, index) => <CommandButton key={command.id} command={command} alignEnd={index === 0} />)}
      {!!overflow.length && <DropdownMenu><Tooltip><TooltipTrigger asChild><DropdownMenuTrigger asChild>
        <Button type="button" ref={overflowTrigger} variant="outline" size="icon" aria-label="More table actions"
          className={alignOverflowEnd ? 'workbench-command-end' : undefined}>{moreIcon}</Button>
      </DropdownMenuTrigger></TooltipTrigger><TooltipContent>More table actions</TooltipContent></Tooltip>
        <DropdownMenuContent align="end" aria-label="More table actions">
          {overflow.map(command => 'menu' in command ? <DropdownMenuGroup key={command.id} aria-label={command.label}>
            <DropdownMenuLabel>{command.label}</DropdownMenuLabel>
            {command.menu.map(item => <ActionItem key={item.id} action={item}
              blocked={command.disabled || command.busy} opener={overflowTrigger} />)}
          </DropdownMenuGroup> : <ActionItem key={command.id} action={command} opener={overflowTrigger} />)}
        </DropdownMenuContent></DropdownMenu>}
      <div ref={measurements} aria-hidden="true" inert className="workbench-command-measure">
        {commands.map(command => <span key={command.id} data-command-measure={command.id}>
          <Button tabIndex={-1} size={command.iconOnly ? 'icon' : 'default'}>{command.icon}{!command.iconOnly && (command.displayLabel ?? command.label)}</Button>
        </span>)}
        <span data-command-measure="overflow"><Button tabIndex={-1} size="icon">{moreIcon}</Button></span>
      </div>
    </div>
  </TooltipProvider>
}

function ActionItem({ action, blocked, opener }: {
  action: CommandAction & { readonly busy?: boolean }; blocked?: boolean; opener: RefObject<HTMLButtonElement | null>
}) {
  return <DropdownMenuItem disabled={action.disabled || action.busy || blocked} onSelect={() => {
    const target = opener.current
    if (target) requestAnimationFrame(() => action.invoke(target))
  }}>
    {action.icon}{action.label}
  </DropdownMenuItem>
}

function CommandButton({ command, alignEnd }: { command: WorkbenchCommand; alignEnd?: boolean }) {
  const opener = useRef<HTMLButtonElement>(null)
  const button = <Button type="button" aria-label={command.label} aria-description={command.description} aria-busy={command.busy || undefined}
    data-active={command.active}
    aria-expanded={command.expanded} aria-haspopup={command.expanded !== undefined ? 'dialog' : undefined}
    disabled={command.disabled || command.busy} ref={command.buttonRef ?? opener}
    variant={command.destructive ? 'destructive' : command.primary ? 'default' : 'outline'} size={command.iconOnly ? 'icon' : 'default'}
    className={alignEnd ? 'workbench-command-end' : undefined}
    onClick={'invoke' in command ? event => command.invoke(event.currentTarget) : undefined}>
    {command.icon}{!command.iconOnly && (command.displayLabel ?? command.label)}
  </Button>
  const trigger = 'menu' in command ? <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger> : button
  const control = command.iconOnly ? <Tooltip><TooltipTrigger asChild>{trigger}</TooltipTrigger><TooltipContent>{command.tooltip ?? command.label}</TooltipContent></Tooltip> : trigger
  if ('menu' in command) return <DropdownMenu>{control}
    <DropdownMenuContent align="end">{command.menu.map(item => <ActionItem key={item.id} action={item} opener={command.buttonRef ?? opener} />)}</DropdownMenuContent>
  </DropdownMenu>
  return control
}
