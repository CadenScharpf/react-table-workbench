import { useState } from "react";
import { ArrowDownUp, Columns3, Eye, Layers, RotateCcw } from "lucide-react";
import { Button } from "../ui/button.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../ui/popover.js";
import type { TableModel } from "../core/index.js";
import type {
  TableDefinition,
  TableRow,
  WorkingView,
} from "../contracts/index.js";
import { ColumnLayoutEditor } from "./ColumnLayoutEditor.js";
import { GroupRules, SortRules } from "./ColumnRules.js";
import { reorderWithin } from "./OrderedList.js";

/** Live and saved view controls use the same canonical layout and sort commands. */
export function ColumnControls({
  definition,
  view,
  model,
  onView,
  onRestoreVisibility,
  inline = false,
  groupingOnly = false,
  section,
  disabled = false,
}: {
  definition: TableDefinition;
  view: WorkingView;
  model: TableModel<TableRow>;
  onView: (change: (view: WorkingView) => WorkingView) => void;
  onRestoreVisibility?: () => Promise<Readonly<Record<string, boolean>>>;
  inline?: boolean;
  groupingOnly?: boolean;
  section?: "columns" | "sort" | "group";
  disabled?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const policy = definition.capabilities;
  const metadata = new Map(
    definition.columns.map((column) => [column.id, column]),
  );
  const layout = new Map(view.columns.map((column) => [column.id, column]));
  const columns = view.columns.flatMap((column) => {
    const definition = metadata.get(column.id);
    return definition
      ? [
          {
            ...column,
            title: definition.title,
            name: column.alias,
            width:
              column.width ??
              model.headers.find((header) => header.id === column.id)?.width ??
              160,
          },
        ]
      : [];
  });

  const move = (source: string, target: string) => {
    const pin = layout.get(source)?.pin;
    if (pin === undefined || disabled || !policy.columnReordering) return;
    const order = model.state.columnOrder;
    const next = reorderWithin(
      order,
      (id) => id,
      (id) => layout.get(id)?.pin === pin,
      source,
      target,
    );
    if (next !== order) model.commands.setColumnOrder(next);
  };

  const restore = async () => {
    if (!onRestoreVisibility || disabled || restoring) return;
    setRestoring(true);
    setError(null);
    try {
      const visibility = await onRestoreVisibility();
      onView((current) => ({
        ...current,
        columns: current.columns.map((column) => ({
          ...column,
          visible: visibility[column.id] !== false,
        })),
      }));
    } catch {
      setError("Visibility could not be restored. Try again.");
    } finally {
      setRestoring(false);
    }
  };

  const rules = {
    columns: definition.columns,
    columnLabel: (id: string) =>
      layout.get(id)?.alias || metadata.get(id)?.title || id,
    columnStatus: (id: string) =>
      layout.get(id)?.visible === false ? "Hidden" : undefined,
    disabled,
  };
  const sorting = policy.sorting && definition.columns.some(column => column.sortable) ? (
    <SortRules
      {...rules}
      sorts={view.sorts}
      onChange={(change) => {
        model.commands.setSort(
          change(view.sorts).map((sort) => ({
            id: sort.columnId,
            desc: sort.direction === "desc",
          })),
        );
      }}
    />
  ) : null;
  const grouping = policy.grouping && definition.columns.some(column => column.groupable) ? (
    <GroupRules
      {...rules}
      groupBy={view.groupBy}
      aggregates={view.aggregates}
      onGroupChange={(change) =>
        onView((current) => ({ ...current, groupBy: change(current.groupBy) }))
      }
      onAggregateChange={(change) =>
        onView((current) => ({
          ...current,
          aggregates: change(current.aggregates),
        }))
      }
    />
  ) : null;

  if (groupingOnly || section === "group") return grouping;
  if (section === "sort") return sorting;

  const content = (
    <section
      aria-label="Column visibility and layout"
      className="min-w-0 space-y-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Column layout</h3>
        {policy.columnVisibility && (
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="pointer-coarse:size-11"
              aria-label="Show all columns"
              title="Show all columns"
              disabled={
                disabled ||
                restoring ||
                columns.every((column) => column.visible)
              }
              onClick={() =>
                onView((current) => ({
                  ...current,
                  columns: current.columns.map((column) => ({
                    ...column,
                    visible: true,
                  })),
                }))
              }
            >
              <Eye aria-hidden="true" />
            </Button>
            {onRestoreVisibility && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="pointer-coarse:size-11"
                aria-label="Restore visibility"
                title="Restore visibility"
                disabled={disabled || restoring}
                onClick={() => void restore()}
              >
                <RotateCcw aria-hidden="true" />
              </Button>
            )}
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <ColumnLayoutEditor
        mode="table"
        columns={columns}
        disabled={disabled}
        canReorder={policy.columnReordering}
        canToggle={policy.columnVisibility}
        canRename={policy.columnRenaming}
        canSize={policy.columnSizing}
        canPin={policy.columnPinning}
        onMove={move}
        onToggle={(id) => {
          const column = layout.get(id);
          if (column) model.commands.setColumnVisibility(id, !column.visible);
        }}
        onRename={(id, alias) =>
          onView((current) => ({
            ...current,
            columns: current.columns.map((column) =>
              column.id === id ? { ...column, alias } : column,
            ),
          }))
        }
        onWidth={(id, width) => {
          if (width !== null) model.commands.setColumnWidth(id, width);
        }}
        onPin={(id, pin) => model.commands.setColumnPin(id, pin)}
      />
    </section>
  );

  if (section === "columns") return content;
  if (inline)
    return (
      <div className="space-y-4">
        {content}
        {sorting}
        {grouping}
      </div>
    );
  return (
    <>
      {(policy.columnVisibility || policy.columnPinning || policy.columnSizing ||
        policy.columnReordering || policy.columnRenaming) && <Popover>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            aria-label="Column visibility and layout"
            title="Column visibility and layout"
          >
            <Columns3 aria-hidden="true" /> Columns
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          aria-label="Columns"
          className="max-h-[min(70dvh,var(--radix-popover-content-available-height))] w-[min(90vw,36rem)] overflow-y-auto"
        >
          {content}
        </PopoverContent>
      </Popover>}
      {sorting && (
        <Popover>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline">
              <ArrowDownUp aria-hidden="true" /> Sort
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            aria-label="Sorting"
            className="max-h-[min(70dvh,var(--radix-popover-content-available-height))] w-[min(90vw,30rem)] overflow-y-auto"
          >
            {sorting}
          </PopoverContent>
        </Popover>
      )}
      {grouping && (
        <Popover>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              aria-description={
                view.groupBy.length
                  ? `${view.groupBy.length} grouped columns`
                  : undefined
              }
            >
              <Layers aria-hidden="true" /> Group
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            aria-label="Grouping and summaries"
            className="max-h-[min(70dvh,var(--radix-popover-content-available-height))] w-[min(90vw,30rem)] overflow-y-auto"
          >
            {grouping}
          </PopoverContent>
        </Popover>
      )}
    </>
  );
}
