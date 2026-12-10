import type { ComponentProps } from 'react'
import { Tooltip as Primitive } from 'radix-ui'
import { classes } from './classes.js'

export const Tooltip = Primitive.Root
export const TooltipProvider = Primitive.Provider
export const TooltipTrigger = Primitive.Trigger
export function TooltipContent({ className, sideOffset = 5, ...props }: ComponentProps<typeof Primitive.Content>) {
  return <Primitive.Portal><Primitive.Content {...props} sideOffset={sideOffset} className={classes('rwb-floating rwb-tooltip', className)} /></Primitive.Portal>
}
