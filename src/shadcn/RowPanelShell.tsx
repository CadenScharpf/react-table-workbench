import { createContext, useContext, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Button } from '../ui/button.js'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '../ui/sheet.js'

export const RowPanelDocked = createContext(true)

/** Responsive presentation can change without replacing the owning panel session. */
export function RowPanelShell({ title, onClose, children, actions, busy, side = 'right',
  closeLabel = 'Close row details', description = 'Record information and available actions.' }: {
  title: string; onClose: () => void; children: ReactNode; actions?: ReactNode; busy?: boolean
  /** Table controls can mirror the record panel on the left. */
  side?: 'left' | 'right'; closeLabel?: string; description?: string
}) {
  const docked = useContext(RowPanelDocked)
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const lastField = useRef<string | undefined>(undefined)
  function focusContent() {
    const field = lastField.current && body.current?.querySelector<HTMLElement>(`[data-row-panel-field="${CSS.escape(lastField.current)}"]`)
    const target = field || heading.current
    target?.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    if (docked) focusContent()
  }, [docked])

  const close = <Button type="button" variant="ghost" size="sm" aria-label={closeLabel} onClick={onClose}>Close</Button>
  const content = <><div ref={body} data-row-panel-body="" className="workbench-row-panel-body"
    onFocusCapture={event => { lastField.current = (event.target as HTMLElement).dataset.rowPanelField }}>
    {children}
  </div>{actions && <footer className="workbench-row-panel-actions">{actions}</footer>}</>

  if (docked) return <section aria-labelledby={id} aria-busy={busy || undefined} className="workbench-row-panel" data-side={side} data-presentation="docked"
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.defaultPrevented) { event.stopPropagation(); onClose() }
    }}>
    <header className="workbench-row-panel-header"><h2 ref={heading} tabIndex={-1} id={id}>{title}</h2>{close}</header>
    {content}
  </section>

  return <Sheet open onOpenChange={open => { if (!open) onClose() }}>
    <SheetContent side={side} className="workbench-row-panel" data-side={side} data-presentation="modal" showCloseButton={false} aria-busy={busy || undefined}
      onOpenAutoFocus={event => { event.preventDefault(); focusContent() }} onCloseAutoFocus={event => event.preventDefault()}>
      <header className="workbench-row-panel-header">
        <SheetTitle ref={heading} tabIndex={-1}>{title}</SheetTitle>{close}
        <SheetDescription className="sr-only">{description}</SheetDescription>
      </header>
      {content}
    </SheetContent>
  </Sheet>
}
