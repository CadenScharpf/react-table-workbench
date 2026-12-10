import type { ComponentProps } from 'react'
import { X } from 'lucide-react'
import { Dialog as Primitive } from 'radix-ui'
import { classes } from './classes.js'

export const Sheet = Primitive.Root
export const SheetTitle = Primitive.Title
export const SheetDescription = Primitive.Description
export function SheetContent({ className, children, side = 'right', showCloseButton = true, ...props }:
  ComponentProps<typeof Primitive.Content> & { side?: 'left' | 'right' | 'top' | 'bottom'; showCloseButton?: boolean }) {
  return <Primitive.Portal>
    <Primitive.Overlay className="rwb-overlay" />
    <Primitive.Content {...props} data-side={side} className={classes('rwb-sheet', className)}>
      {children}
      {showCloseButton && <Primitive.Close className="rwb-dialog-close" aria-label="Close"><X size={16} /></Primitive.Close>}
    </Primitive.Content>
  </Primitive.Portal>
}
