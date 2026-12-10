import { useId, useLayoutEffect, useRef, useState } from "react";
import {
  Eye,
  EyeOff,
  PanelLeft,
  PanelRight,
  Pencil,
  Pin,
  PinOff,
  Search,
} from "lucide-react";
import { Button } from "../ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.js";
import { Input } from "../ui/input.js";
import { OrderedList } from "./OrderedList.js";

type PinSide = "left" | "right" | null;
type Column = {
  id: string;
  title: string;
  name: string | null;
  width: number | null;
  pin: PinSide;
  visible: boolean;
};
const zones = [
  { id: "left", label: "Pinned left" },
  { id: null, label: "Unpinned" },
  { id: "right", label: "Pinned right" },
] as const;

function WidthField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: number | null;
  onChange: (width: number | null) => void;
  disabled: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (text: string) => {
    const width = text === "" ? null : Number(text);
    if (
      width !== value &&
      (width === null ||
        (Number.isInteger(width) && width >= 40 && width <= 2000))
    )
      onChange(width);
    setDraft(null);
  };
  return (
    <div className="relative w-20 shrink-0">
      <Input
        type="number"
        aria-label={label}
        title="Width in pixels"
        min={40}
        max={2000}
        step={1}
        inputMode="numeric"
        className="h-8 appearance-none pr-6 tabular-nums pointer-coarse:h-11 [&::-webkit-inner-spin-button]:appearance-none"
        placeholder="Auto"
        disabled={disabled}
        value={draft ?? value ?? ""}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={(event) => commit(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit(event.currentTarget.value);
          }
        }}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-xs text-muted-foreground"
      >
        px
      </span>
    </div>
  );
}

/** A table column and an export column use the same rows with different capabilities. */
export function ColumnLayoutEditor({
  columns,
  mode,
  disabled = false,
  canReorder,
  canToggle,
  canRename,
  canSize,
  canPin,
  onMove,
  onToggle,
  onRename,
  onWidth,
  onPin,
}: {
  columns: readonly Column[];
  mode: "table" | "export";
  disabled?: boolean;
  canReorder: boolean;
  canToggle: boolean;
  canRename: boolean;
  canSize: boolean;
  canPin?: boolean;
  onMove: (source: string, target: string) => void;
  onToggle: (id: string) => void;
  onRename: (id: string, name: string | null) => void;
  onWidth: (id: string, width: number | null) => void;
  onPin?: (id: string, pin: PinSide) => void;
}) {
  const [search, setSearch] = useState("");
  const baseId = useId();
  const root = useRef<HTMLDivElement>(null);
  const pinFocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (pinFocus.current) {
      root.current?.ownerDocument.getElementById(pinFocus.current)?.focus();
      pinFocus.current = null;
    }
  });

  const exportMode = mode === "export";
  const count = columns.filter((column) => column.visible).length;
  const query = search.trim().toLowerCase();
  const countLabel = exportMode ? "included" : "visible";
  const rows = columns
    .filter(
      (column) =>
        !query ||
        column.title.toLowerCase().includes(query) ||
        column.name?.toLowerCase().includes(query),
    )
    .map((column) => ({
      ...column,
      label: column.name || column.title,
      reorderable: canReorder && (!exportMode || column.visible),
    }));
  const hasPinned =
    !exportMode && columns.some((column) => column.pin !== null);
  const sections = hasPinned
    ? zones.map((zone) => ({
        label: zone.label,
        rows: rows.filter((row) => row.pin === zone.id),
      }))
    : [{ label: exportMode ? "Export columns" : "Table columns", rows }];

  return (
    <div ref={root} className="@container min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-32 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            className="pl-8"
            aria-label="Find a column"
            placeholder="Find a column…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <span
          className="shrink-0 text-xs text-muted-foreground"
          aria-live="polite"
        >
          {count} of {columns.length} {countLabel}
        </span>
      </div>
      {canReorder && query && (
        <p className="text-xs text-muted-foreground">
          Clear search to reorder.
        </p>
      )}
      {!rows.length && (
        <p className="py-2 text-sm text-muted-foreground">
          {query ? "No matching columns." : "No columns available."}
        </p>
      )}
      {sections
        .filter((section) => section.rows.length)
        .map((section) => (
          <div key={section.label}>
            {hasPinned && (
              <h4 className="px-1 py-1 text-xs font-medium text-muted-foreground">
                {section.label}
              </h4>
            )}
            <OrderedList
              items={section.rows}
              label={section.label}
              disabled={disabled || !!query}
              onMove={onMove}
            >
              {(column, handle) => {
                const excluded = exportMode && !column.visible;
                const fieldDisabled = disabled || excluded;
                const pinId = baseId + "-pin-" + encodeURIComponent(column.id);
                const PinIcon =
                  column.pin === "left"
                    ? PanelLeft
                    : column.pin === "right"
                      ? PanelRight
                      : Pin;
                const visibilityLabel = exportMode
                  ? `${column.visible ? "Exclude" : "Include"} ${column.title}`
                  : `Show ${column.title}`;
                return (
                  <div
                    data-hidden={!column.visible || undefined}
                    className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-1.5 gap-y-1 rounded-md px-1 py-0.5 hover:bg-muted/50 data-[hidden=true]:text-muted-foreground"
                  >
                    {canReorder && (
                      <span className="col-start-1 row-span-2 min-w-6 self-start @xs:row-span-1 pointer-coarse:min-w-11">
                        {handle}
                      </span>
                    )}
                    <div className="relative col-start-2 min-w-0">
                      {canRename && !excluded ? (
                        <>
                          <Input
                            className="h-8 border-transparent bg-transparent pr-7 shadow-none placeholder:text-current hover:border-input pointer-coarse:h-11"
                            aria-label={
                              exportMode
                                ? `${column.title} report title`
                                : `Name for ${column.title}`
                            }
                            title={`Original name: ${column.title}. Clear to restore.`}
                            maxLength={200}
                            disabled={fieldDisabled}
                            placeholder={column.title}
                            value={column.name ?? ""}
                            onChange={(event) =>
                              onRename(column.id, event.target.value || null)
                            }
                          />
                          <Pencil
                            aria-hidden="true"
                            className="pointer-events-none absolute top-1/2 right-2 size-3 -translate-y-1/2 text-muted-foreground"
                          />
                        </>
                      ) : (
                        <span
                          className="block truncate px-2 py-1 text-sm"
                          title={column.label}
                        >
                          {column.label}
                        </span>
                      )}
                    </div>
                    <div className="col-start-2 row-start-2 flex min-w-0 items-center justify-end gap-1.5 @xs:col-start-3 @xs:row-start-1">
                      {canSize && !excluded && (
                        <WidthField
                          label={
                            exportMode
                              ? `${column.title} report width`
                              : `Width for ${column.title}`
                          }
                          value={column.width}
                          disabled={fieldDisabled}
                          onChange={(width) => onWidth(column.id, width)}
                        />
                      )}
                      {canPin && onPin && (
                        <DropdownMenu modal={false}>
                          <DropdownMenuTrigger asChild>
                            <Button
                              id={pinId}
                              type="button"
                              size="icon-sm"
                              variant={column.pin ? "secondary" : "ghost"}
                              className="pointer-coarse:size-11"
                              disabled={fieldDisabled}
                              aria-label={`Pin ${column.title}`}
                              aria-description={
                                column.pin
                                  ? `Pinned ${column.pin}`
                                  : "Not pinned"
                              }
                              title={
                                column.pin
                                  ? `Pinned ${column.pin}`
                                  : "Not pinned"
                              }
                            >
                              <PinIcon aria-hidden="true" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuRadioGroup
                              value={column.pin ?? "none"}
                              onValueChange={(side) => {
                                const next =
                                  side === "left" || side === "right"
                                    ? side
                                    : null;
                                if (next === column.pin) return;
                                pinFocus.current = pinId;
                                onPin(column.id, next);
                              }}
                            >
                              <DropdownMenuRadioItem value="left">
                                <PanelLeft aria-hidden="true" /> Pin left
                              </DropdownMenuRadioItem>
                              <DropdownMenuRadioItem value="none">
                                <PinOff aria-hidden="true" /> Unpinned
                              </DropdownMenuRadioItem>
                              <DropdownMenuRadioItem value="right">
                                <PanelRight aria-hidden="true" /> Pin right
                              </DropdownMenuRadioItem>
                            </DropdownMenuRadioGroup>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                      {canToggle && (
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          className="pointer-coarse:size-11"
                          aria-label={visibilityLabel}
                          aria-pressed={exportMode ? undefined : column.visible}
                          title={
                            exportMode
                              ? visibilityLabel
                              : `${column.visible ? "Hide" : "Show"} ${column.title}`
                          }
                          disabled={
                            disabled ||
                            (exportMode && column.visible && count === 1)
                          }
                          onClick={() => onToggle(column.id)}
                        >
                          {column.visible ? (
                            <Eye aria-hidden="true" />
                          ) : (
                            <EyeOff aria-hidden="true" />
                          )}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              }}
            </OrderedList>
          </div>
        ))}
    </div>
  );
}
