import type { ComponentProps } from 'react'
import { classes } from './classes.js'
export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input {...props} className={classes('rwb-input', className)} />
}
