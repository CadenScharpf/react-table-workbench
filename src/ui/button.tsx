import type { ComponentProps } from 'react'
import { Slot } from 'radix-ui'
import { classes } from './classes.js'

type Props = ComponentProps<'button'> & {
  asChild?: boolean
  size?: 'default' | 'sm' | 'icon' | 'icon-sm' | 'icon-xs'
  variant?: 'default' | 'outline' | 'ghost' | 'link' | 'destructive' | 'secondary'
}

export function Button({ asChild, className, size = 'default', variant = 'default', type, ...props }: Props) {
  const Component = asChild ? Slot.Root : 'button'
  return <Component {...props} type={asChild ? type : type ?? 'button'} className={classes('rwb-button', className)}
    data-size={size} data-variant={variant} />
}
