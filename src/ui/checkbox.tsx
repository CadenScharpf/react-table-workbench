import type { ComponentProps } from 'react'
import { Check, Minus } from 'lucide-react'
import { Checkbox as Primitive } from 'radix-ui'
import { classes } from './classes.js'

export function Checkbox({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root {...props} className={classes('rwb-checkbox', className)}>
    <Primitive.Indicator className="rwb-checkbox-indicator"><Check className="rwb-checked" size={14} /><Minus className="rwb-mixed" size={14} /></Primitive.Indicator>
  </Primitive.Root>
}
