import type { ComponentProps } from 'react'
import { Popover as Primitive } from 'radix-ui'
import { classes } from './classes.js'

export const Popover = Primitive.Root
export const PopoverTrigger = Primitive.Trigger
export function PopoverContent({ className, sideOffset = 6, ...props }: ComponentProps<typeof Primitive.Content>) {
  return <Primitive.Portal><Primitive.Content {...props} sideOffset={sideOffset} className={classes('rwb-floating rwb-popover', className)} /></Primitive.Portal>
}
