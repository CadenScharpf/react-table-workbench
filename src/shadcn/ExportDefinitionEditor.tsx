import { useId, useState } from "react";
import { Input } from "../ui/input.js";
import type {
  ExportTemplate,
  TableDefinition,
  WorkingView,
} from "../contracts/index.js";
import { ColumnLayoutEditor } from "./ColumnLayoutEditor.js";
import { GroupRules, SortRules } from "./ColumnRules.js";
import { reorderWithin } from "./OrderedList.js";
import { ViewFilterEditor } from "./TableFilters.js";

export type ExportDefinitionEditorProps = {
  draft: ExportTemplate;
  onChange: (change: (current: ExportTemplate) => ExportTemplate) => void;
  definition: Pick<TableDefinition, "columns" | "capabilities" | "limits"> & {
    baseline?: Pick<WorkingView, "columns">;
  };
  disabled?: boolean;
  selectionSupported?: boolean;
  orientationSupported?: boolean;
};

type OutputColumn = ExportTemplate["columns"][number];
type ExcludedColumn = { column: OutputColumn; index: number };

/** One export document form for temporary runs and saved templates. */
export function ExportDefinitionEditor({
  draft,
  onChange,
  definition,
  disabled = false,
  selectionSupported = true,
  orientationSupported = true,
}: ExportDefinitionEditorProps) {
  const id = useId();
  const { columns: available, capabilities: policy } = definition;
  // Exclusions live only in this editor. The export document still contains only output columns.
  const [excluded, setExcluded] = useState<ReadonlyMap<string, ExcludedColumn>>(
    () => new Map(),
  );
  const included = new Map(draft.columns.map((column) => [column.id, column]));
  const metadata = new Map(available.map((column) => [column.id, column]));
  const baseline = new Map(
    definition.baseline?.columns.map((column, index) => [
      column.id,
      { index, width: column.width },
    ]),
  );
  const baseOrder = (column: OutputColumn) =>
    baseline.get(column.id)?.index ?? Number.MAX_SAFE_INTEGER;
  const ordered = [...draft.columns];
  if (policy.columnVisibility) {
    for (const { column, index } of [...excluded.values()].sort(
      (a, b) => a.index - b.index,
    )) {
      if (!included.has(column.id) && metadata.has(column.id))
        ordered.splice(index, 0, column);
    }
    const known = new Set(ordered.map((column) => column.id));
    for (const column of available) {
      if (!known.has(column.id))
        ordered.push({
          id: column.id,
          title: null,
          width: baseline.get(column.id)?.width ?? null,
        });
    }
  }
  if (!policy.columnReordering)
    ordered.sort((a, b) => baseOrder(a) - baseOrder(b));
  const columns = ordered.map((column) => ({
    id: column.id,
    title: metadata.get(column.id)?.title ?? column.id,
    name: column.title,
    width: column.width,
    visible: included.has(column.id),
    pin: null,
  }));
  const filterView: WorkingView = {
    version: 1,
    columns: draft.columns.map((column) => ({
      id: column.id,
      visible: true,
      alias: column.title,
      width: column.width,
      pin: null,
    })),
    pageSize: 1,
    sorts: draft.sorts,
    groupBy: draft.groupBy,
    aggregates: draft.aggregates,
    globalSearch: draft.globalSearch,
    columnFilters: draft.columnFilters,
    advancedFilter: draft.advancedFilter,
  };

  function toggle(columnId: string) {
    if (!policy.columnVisibility || disabled) return;
    const index = ordered.findIndex((column) => column.id === columnId);
    const column = ordered[index];
    if (!column) return;
    if (included.has(columnId)) {
      if (draft.columns.length <= 1) return;
      setExcluded((current) =>
        new Map(current).set(columnId, { column, index }),
      );
      onChange((current) =>
        current.columns.length <= 1
          ? current
          : {
              ...current,
              columns: current.columns.filter((item) => item.id !== columnId),
            },
      );
    } else {
      const preceding = new Set(ordered.slice(0, index).map((item) => item.id));
      setExcluded((current) => {
        const next = new Map(current);
        next.delete(columnId);
        return next;
      });
      onChange((current) => {
        if (current.columns.some((item) => item.id === columnId))
          return current;
        const columns = [...current.columns];
        const position = columns.filter((item) =>
          preceding.has(item.id),
        ).length;
        columns.splice(position, 0, column);
        return { ...current, columns };
      });
    }
  }

  const editColumn = (
    columnId: string,
    change: Partial<Pick<OutputColumn, "title" | "width">>,
  ) =>
    onChange((current) => ({
      ...current,
      columns: current.columns.map((column) =>
        columnId === column.id ? { ...column, ...change } : column,
      ),
    }));
  const rules = {
    columns: available,
    disabled,
    mode: "export" as const,
    columnLabel: (id: string) =>
      included.get(id)?.title ||
      excluded.get(id)?.column.title ||
      metadata.get(id)?.title ||
      id,
    columnStatus: (id: string) => (included.has(id) ? undefined : "Excluded"),
  };

  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <label htmlFor={id + "-format"}>Format</label>
          <select
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            id={id + "-format"}
            value={draft.format}
            onChange={(event) =>
              onChange((current) => ({
                ...current,
                format: event.target.value as ExportTemplate["format"],
              }))
            }
          >
            <option value="xlsx">Excel</option>
            <option value="csv">CSV</option>
            <option value="pdf">PDF</option>
            <option value="clipboard">Clipboard</option>
          </select>
        </div>
        <div className="space-y-2">
          <label htmlFor={id + "-scope"}>Row scope</label>
          <select
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            id={id + "-scope"}
            value={draft.rowScope}
            onChange={(event) =>
              onChange((current) => ({
                ...current,
                rowScope: event.target.value as ExportTemplate["rowScope"],
              }))
            }
          >
            <option value="selected" disabled={!selectionSupported}>
              Selected
            </option>
            <option value="visible">Visible page</option>
            <option value="all">All matching</option>
          </select>
        </div>
      </div>
      <section aria-label="Included columns" className="min-w-0 space-y-2">
        <h3 className="font-medium">Columns</h3>
        <ColumnLayoutEditor
          mode="export"
          columns={columns}
          disabled={disabled}
          canReorder={policy.columnReordering}
          canToggle={policy.columnVisibility}
          canRename={policy.columnRenaming}
          canSize={
            policy.columnSizing &&
            (draft.format === "xlsx" || draft.format === "pdf")
          }
          onMove={(source, target) => {
            if (disabled || !policy.columnReordering) return;
            onChange((current) => ({
              ...current,
              columns: reorderWithin(
                current.columns,
                (column) => column.id,
                () => true,
                source,
                target,
              ),
            }));
          }}
          onToggle={toggle}
          onRename={(id, title) => editColumn(id, { title })}
          onWidth={(id, width) => editColumn(id, { width })}
        />
      </section>
      <label className="block">
        Report search{" "}
        <Input
          value={draft.globalSearch}
          maxLength={definition.limits.searchLength}
          disabled={!policy.filtering}
          onChange={(event) =>
            onChange((current) => ({
              ...current,
              globalSearch: event.target.value,
            }))
          }
        />
      </label>
      {policy.sorting && (
        <SortRules
          {...rules}
          sorts={draft.sorts}
          onChange={(change) =>
            onChange((current) => ({
              ...current,
              sorts: change(current.sorts),
            }))
          }
        />
      )}
      <section aria-label="Report filter">
        <ViewFilterEditor
          definition={definition}
          view={filterView}
          disabled={disabled}
          onChange={(change) =>
            onChange((current) => {
              const next = change({
                ...filterView,
                globalSearch: current.globalSearch,
                columnFilters: current.columnFilters,
                advancedFilter: current.advancedFilter,
              });
              return {
                ...current,
                globalSearch: next.globalSearch,
                columnFilters: next.columnFilters,
                advancedFilter: next.advancedFilter,
              };
            })
          }
        />
      </section>
      {policy.grouping && (
        <GroupRules
          {...rules}
          groupBy={draft.groupBy}
          aggregates={draft.aggregates}
          onGroupChange={(change) =>
            onChange((current) => ({
              ...current,
              groupBy: change(current.groupBy),
            }))
          }
          onAggregateChange={(change) =>
            onChange((current) => ({
              ...current,
              aggregates: change(current.aggregates),
            }))
          }
        />
      )}
      {orientationSupported && draft.format === "pdf" && (
        <label>
          Page orientation{" "}
          <select
            aria-label="Page orientation"
            value={draft.layout.orientation}
            onChange={(event) =>
              onChange((current) => ({
                ...current,
                layout: {
                  orientation: event.target.value as "portrait" | "landscape",
                },
              }))
            }
          >
            <option value="portrait">Portrait</option>
            <option value="landscape">Landscape</option>
          </select>
        </label>
      )}
    </fieldset>
  );
}
