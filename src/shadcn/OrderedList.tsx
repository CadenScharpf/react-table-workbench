import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { Button } from "../ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.js";

/** Move within a subset, retaining the slots of items outside that subset. */
export function reorderWithin<T>(
  items: readonly T[],
  idOf: (item: T) => string,
  eligible: (item: T) => boolean,
  source: string,
  target: string,
): readonly T[] {
  if (source === target) return items;
  const ordered = items.filter(eligible);
  const from = ordered.findIndex((item) => idOf(item) === source);
  const to = ordered.findIndex((item) => idOf(item) === target);
  const item = ordered[from];
  if (item === undefined || to < 0) return items;
  ordered.splice(from, 1);
  ordered.splice(to, 0, item);
  let index = 0;
  return items.map((entry) => (eligible(entry) ? ordered[index++]! : entry));
}

type Item = { id: string; label: string; reorderable?: boolean };
type Gesture = {
  pointerId: number;
  source: string;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  order: string;
  frame: number;
  scroll: HTMLElement;
};

function scrollParent(element: HTMLElement): HTMLElement {
  for (
    let parent = element.parentElement;
    parent;
    parent = parent.parentElement
  ) {
    if (
      /auto|scroll/.test(getComputedStyle(parent).overflowY) &&
      parent.scrollHeight > parent.clientHeight
    )
      return parent;
  }
  return (
    (element.ownerDocument.scrollingElement as HTMLElement) ??
    element.ownerDocument.documentElement
  );
}

/** Pointer drag and an accessible click/tap/keyboard menu share one move command. */
export function OrderedList<T extends Item>({
  items,
  label,
  disabled,
  onMove,
  children,
}: {
  items: readonly T[];
  label: string;
  disabled?: boolean;
  onMove: (source: string, target: string) => void;
  children: (item: T, handle: ReactNode) => ReactNode;
}) {
  const list = useRef<HTMLOListElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [drop, setDrop] = useState<{
    source: string;
    target: string | null;
  } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const ids = items
    .filter((item) => item.reorderable !== false)
    .map((item) => item.id);
  const order = JSON.stringify(ids);

  useEffect(
    () => () => {
      if (gesture.current) cancelAnimationFrame(gesture.current.frame);
    },
    [],
  );

  function targetAt(x: number, y: number) {
    const element = list.current?.ownerDocument
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>("[data-order-item]");
    return element?.parentElement === list.current
      ? element?.dataset.orderItem
      : undefined;
  }

  function announceMove(source: string, target: string) {
    if (
      disabled ||
      source === target ||
      !ids.includes(source) ||
      !ids.includes(target)
    )
      return;
    onMove(source, target);
    const item = items.find((row) => row.id === source);
    setAnnouncement(
      `${item?.label} moved to position ${ids.indexOf(target) + 1} of ${ids.length}.`,
    );
  }

  function begin(event: PointerEvent<HTMLButtonElement>, source: string) {
    // The menu opens on click instead of pointer down so the same control can drag.
    event.preventDefault();
    if (event.button !== 0 || !event.isPrimary || gesture.current || disabled)
      return;
    suppressClick.current = false;
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = {
      pointerId: event.pointerId,
      source,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      active: false,
      order,
      frame: 0,
      scroll: scrollParent(event.currentTarget),
    };
  }

  function updatePointer(event: PointerEvent<HTMLButtonElement>) {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    current.x = event.clientX;
    current.y = event.clientY;
    const updateTarget = () => {
      const target = targetAt(current.x, current.y);
      const next = target && ids.includes(target) ? target : null;
      setDrop((previous) =>
        previous?.source === current.source && previous.target === next
          ? previous
          : { source: current.source, target: next },
      );
    };
    if (!current.active) {
      if (Math.abs(current.y - current.startY) < 5) return;
      current.active = true;
      suppressClick.current = true;
      setMenu(null);
      const scrollFrame = () => {
        if (gesture.current !== current) return;
        const { scroll, y } = current;
        const documentScroller =
          scroll === scroll.ownerDocument.scrollingElement;
        const rect = scroll.getBoundingClientRect();
        const top = documentScroller ? 0 : Math.max(0, rect.top);
        const bottom = documentScroller
          ? window.innerHeight
          : Math.min(window.innerHeight, rect.bottom);
        const edge = Math.min(36, (bottom - top) / 4);
        if (y >= top && y <= bottom) {
          const delta = y < top + edge ? -10 : y > bottom - edge ? 10 : 0;
          if (delta) {
            scroll.scrollTop += delta;
            updateTarget();
          }
        }
        current.frame = requestAnimationFrame(scrollFrame);
      };
      current.frame = requestAnimationFrame(scrollFrame);
    }
    updateTarget();
  }

  function finish(event?: PointerEvent<HTMLButtonElement>, commit = false) {
    const current = gesture.current;
    if (!current || (event && current.pointerId !== event.pointerId)) return;
    gesture.current = null;
    cancelAnimationFrame(current.frame);
    setDrop(null);
    if (commit && event && current.active && current.order === order) {
      const target = targetAt(event.clientX, event.clientY);
      if (target) announceMove(current.source, target);
    }
  }

  return (
    <>
      <ol
        ref={list}
        aria-label={label}
        role="list"
        className="m-0 list-none space-y-0.5 p-0"
      >
        {items.map((item) => {
          const index = ids.indexOf(item.id);
          const enabled = !disabled && index >= 0 && ids.length > 1;
          const target = drop?.target === item.id && drop.source !== item.id;
          const handle =
            item.reorderable === false ? null : (
              <DropdownMenu
                modal={false}
                open={menu === item.id && enabled}
                onOpenChange={(open) => setMenu(open ? item.id : null)}
              >
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="touch-none cursor-grab text-muted-foreground pointer-coarse:size-11"
                    aria-label={`Reorder ${item.label}`}
                    title={`Reorder ${item.label}`}
                    disabled={!enabled}
                    onPointerDown={(event) => begin(event, item.id)}
                    onPointerMove={updatePointer}
                    onPointerUp={(event) => finish(event, true)}
                    onPointerCancel={(event) => finish(event)}
                    onLostPointerCapture={(event) => finish(event)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape" && gesture.current) {
                        event.stopPropagation();
                        finish();
                      }
                    }}
                    onClick={() => {
                      if (!suppressClick.current)
                        setMenu(menu === item.id ? null : item.id);
                      suppressClick.current = false;
                    }}
                  >
                    <GripVertical aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem
                    disabled={index < 1}
                    onSelect={() => announceMove(item.id, ids[index - 1]!)}
                  >
                    <ArrowUp aria-hidden="true" /> Move up
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={index >= ids.length - 1}
                    onSelect={() => announceMove(item.id, ids[index + 1]!)}
                  >
                    <ArrowDown aria-hidden="true" /> Move down
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            );
          return (
            <li
              key={item.id}
              data-order-item={item.id}
              data-dragging={drop?.source === item.id || undefined}
              data-drop={
                target
                  ? ids.indexOf(drop.source) > index
                    ? "before"
                    : "after"
                  : undefined
              }
              className="relative rounded-md data-[dragging=true]:bg-accent data-[drop=before]:before:absolute data-[drop=before]:before:inset-x-0 data-[drop=before]:before:top-0 data-[drop=before]:before:z-10 data-[drop=before]:before:border-t-2 data-[drop=before]:before:border-primary data-[drop=after]:after:absolute data-[drop=after]:after:inset-x-0 data-[drop=after]:after:bottom-0 data-[drop=after]:after:z-10 data-[drop=after]:after:border-b-2 data-[drop=after]:after:border-primary"
            >
              {children(item, handle)}
            </li>
          );
        })}
      </ol>
      {announcement && (
        <span className="sr-only" role="status">
          {announcement}
        </span>
      )}
    </>
  );
}
