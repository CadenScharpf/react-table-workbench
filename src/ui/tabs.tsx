import type { ComponentProps } from 'react'
import { Tabs as Primitive } from 'radix-ui'
import { classes } from './classes.js'

export const Tabs = Primitive.Root
export const TabsContent = Primitive.Content
export function TabsList({ className, ...props }: ComponentProps<typeof Primitive.List>) {
  return <Primitive.List {...props} className={classes('rwb-tabs', className)} />
}
export function TabsTrigger({ className, ...props }: ComponentProps<typeof Primitive.Trigger>) {
  return <Primitive.Trigger {...props} className={classes('rwb-tab', className)} />
}
