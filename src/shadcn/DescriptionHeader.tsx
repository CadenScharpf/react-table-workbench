import { useState, type ReactElement } from 'react'

import type { DescriptionDocument } from '../core/descriptions.js'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip.js'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover.js'
import { DescriptionContent } from './DescriptionContent.js'
import { descriptionText } from '../core/descriptions.js'

export function DescriptionHeader({ title, content, children }: {
  title: string; content?: DescriptionDocument | null; children: ReactElement
}) {
  const [open, setOpen] = useState(false)
  const [hover, setHover] = useState(false)
  if (!content || !descriptionText(content).trim()) return children
  return <>
    <TooltipProvider delayDuration={350}>
      <Tooltip open={hover && !open} onOpenChange={setHover}>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent className="max-h-[40vh] max-w-[min(24rem,calc(100vw-2rem))] overflow-y-auto">
          <DescriptionContent content={content} />
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
    <Popover open={open} onOpenChange={value => { setOpen(value); setHover(false) }}>
      <PopoverTrigger asChild>
        <button type="button" draggable={false} data-description-control
          aria-label={`Description for ${title}`}
          className="inline-flex size-6 shrink-0 cursor-pointer! items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring"
          onPointerDown={event => event.stopPropagation()}
          onClick={event => event.stopPropagation()}
          onDragStart={event => { event.preventDefault(); event.stopPropagation() }}>
          <span aria-hidden="true" className="text-xs font-semibold">ⓘ</span>
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label={`Description for ${title}`} tabIndex={-1}
        className="max-h-[min(60vh,28rem)] w-96 max-w-[calc(100vw-2rem)] overflow-y-auto"
        onClick={event => event.stopPropagation()}>
        <p className="mb-2 font-medium">{title}</p>
        <DescriptionContent content={content} />
      </PopoverContent>
    </Popover>
  </>
}
