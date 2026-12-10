import type { ComponentProps } from 'react'
import { classes } from './classes.js'
export function Table({ className, containerProps, ...props }: ComponentProps<'table'> & { containerProps?: ComponentProps<'div'> }) {
  return <div {...containerProps}><table {...props} className={classes('rwb-table', className)} /></div>
}
export function TableBody({ className, ...props }: ComponentProps<'tbody'>) {
  return <tbody {...props} className={classes('rwb-body', className)} />
}
export function TableCell({ className, ...props }: ComponentProps<'td'>) {
  return <td {...props} className={classes('rwb-cell', className)} />
}
export function TableHead({ className, ...props }: ComponentProps<'th'>) {
  return <th {...props} className={classes('rwb-head', className)} />
}
export function TableHeader({ className, ...props }: ComponentProps<'thead'>) {
  return <thead {...props} className={classes('rwb-header', className)} />
}
export function TableRow({ className, ...props }: ComponentProps<'tr'>) {
  return <tr {...props} className={classes('rwb-row', className)} />
}
