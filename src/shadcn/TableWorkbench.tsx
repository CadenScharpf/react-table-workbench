import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { DataTable, type DataTableProps } from './DataTable.js'
import { RowPanelDocked } from './RowPanelShell.js'

/** Optional, explicit workflow regions compose around the same lightweight renderer. */
export function TableWorkbench<TRecord extends object>({ regions, ...props }: DataTableProps<TRecord> & {
  regions?: { toolbar?: ReactNode; footer?: ReactNode; controls?: ReactNode; panel?: ReactNode }
}) {
  const container = useRef<HTMLElement>(null)
  const [docked, setDocked] = useState(() => typeof ResizeObserver === 'undefined')
  useLayoutEffect(() => {
    const element = container.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const measure = () => setDocked(element.clientWidth >= 75 * parseFloat(getComputedStyle(document.documentElement).fontSize))
    const observer = new ResizeObserver(measure)
    measure()
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return <section ref={container} aria-label={`${props.label} workbench`} className="workbench-layout" style={props.fill ? { flex: '1 1 auto' } : undefined}>
    <RowPanelDocked.Provider value={docked}>
      {regions?.controls}
      <div className="workbench-table-region">{regions?.toolbar}<DataTable {...props} />{regions?.footer}</div>
      {regions?.panel}
    </RowPanelDocked.Provider>
  </section>
}
