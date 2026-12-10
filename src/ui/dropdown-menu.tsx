import type { ComponentProps } from 'react'
import { Check } from 'lucide-react'
import { DropdownMenu as Primitive } from 'radix-ui'
import { classes } from './classes.js'

export const DropdownMenu = Primitive.Root
export const DropdownMenuTrigger = Primitive.Trigger
export const DropdownMenuGroup = Primitive.Group
export const DropdownMenuRadioGroup = Primitive.RadioGroup
export function DropdownMenuContent({ className, sideOffset = 5, ...props }: ComponentProps<typeof Primitive.Content>) {
  return <Primitive.Portal><Primitive.Content {...props} sideOffset={sideOffset} className={classes('rwb-floating rwb-menu', className)} /></Primitive.Portal>
}
export function DropdownMenuLabel({ className, ...props }: ComponentProps<typeof Primitive.Label>) {
  return <Primitive.Label {...props} className={classes('rwb-menu-label', className)} />
}
export function DropdownMenuItem({ className, ...props }: ComponentProps<typeof Primitive.Item>) {
  return <Primitive.Item {...props} className={classes('rwb-menu-item', className)} />
}
export function DropdownMenuRadioItem({ className, children, ...props }: ComponentProps<typeof Primitive.RadioItem>) {
  return <Primitive.RadioItem {...props} className={classes('rwb-menu-item', className)}>
    <Primitive.ItemIndicator><Check size={14} /></Primitive.ItemIndicator>{children}
  </Primitive.RadioItem>
}
