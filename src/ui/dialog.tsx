import type { ComponentProps } from 'react'
import { X } from 'lucide-react'
import { Dialog as Primitive } from 'radix-ui'
import { classes } from './classes.js'

export const Dialog = Primitive.Root
export const DialogDescription = Primitive.Description
export const DialogTitle = Primitive.Title

export function DialogHeader({ className, ...props }: ComponentProps<'header'>) {
  return <header {...props} className={classes('rwb-dialog-header', className)} />
}
export function DialogFooter({ className, ...props }: ComponentProps<'footer'>) {
  return <footer {...props} className={classes('rwb-dialog-footer', className)} />
}

export function DialogContent({ className, children, showCloseButton = true, ...props }:
  ComponentProps<typeof Primitive.Content> & { showCloseButton?: boolean }) {
  return <Primitive.Portal>
    <Primitive.Overlay className="rwb-overlay" />
    <Primitive.Content {...props} className={classes('rwb-dialog', className)}>
      {children}
      {showCloseButton && <Primitive.Close className="rwb-dialog-close" aria-label="Close"><X size={16} /></Primitive.Close>}
    </Primitive.Content>
  </Primitive.Portal>
}
