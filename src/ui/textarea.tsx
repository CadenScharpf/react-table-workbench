import type { ComponentProps } from 'react'
import { classes } from './classes.js'
export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea {...props} className={classes('rwb-input', className)} />
}
