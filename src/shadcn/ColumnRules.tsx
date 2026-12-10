import { X } from "lucide-react";
import { Button } from "../ui/button.js";
import type { TableDefinition, WorkingView } from "../contracts/index.js";
import { OrderedList, reorderWithin } from "./OrderedList.js";

type Criteria = Pick<WorkingView, "sorts" | "groupBy" | "aggregates">;
type RuleProps = {
  columns: TableDefinition["columns"];
  columnLabel: (id: string) => string;
  columnStatus: (id: string) => string | undefined;
  disabled?: boolean;
  mode?: "table" | "export";
};

const selectStyle =
  "min-h-8 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm pointer-coarse:min-h-11";

function RemoveRule({
  label,
  onClick,
  disabled,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="pointer-coarse:size-11"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <X aria-hidden="true" />
    </Button>
  );
}

export function SortRules({
  columns,
  columnLabel,
  columnStatus,
  disabled,
  mode = "table",
  sorts,
  onChange,
}: RuleProps & {
  sorts: Criteria["sorts"];
  onChange: (change: (sorts: Criteria["sorts"]) => Criteria["sorts"]) => void;
}) {
  const sortable = columns.filter((column) => column.sortable);
  const available = sortable.filter(
    (column) => !sorts.some((sort) => sort.columnId === column.id),
  );
  const label = mode === "export" ? "Report sort" : "Sort";
  const items = sorts.map((sort) => ({
    ...sort,
    id: sort.columnId,
    label: columnLabel(sort.columnId) + " sort",
  }));
  return (
    <section
      aria-label={mode === "export" ? "Report sorting" : "Sorting"}
      className="min-w-0 space-y-2"
    >
      <h3 className="font-medium">
        {mode === "export" ? "Report sorting" : "Sort"}
      </h3>
      <OrderedList
        items={items}
        label="Sort priority"
        disabled={disabled}
        onMove={(source, target) =>
          onChange((current) =>
            reorderWithin(
              current,
              (sort) => sort.columnId,
              () => true,
              source,
              target,
            ),
          )
        }
      >
        {(sort, handle) => (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 rounded-md p-1 hover:bg-muted/50">
            {handle}
            <select
              aria-label={`${label} ${sorts.findIndex((item) => item.columnId === sort.id) + 1} column`}
              className={`${selectStyle} min-w-24 flex-1`}
              disabled={disabled}
              value={sort.id}
              onChange={(event) => {
                const columnId = event.target.value;
                onChange((current) =>
                  current.some((item) => item.columnId === columnId)
                    ? current
                    : current.map((item) =>
                        item.columnId === sort.id
                          ? { ...item, columnId }
                          : item,
                      ),
                );
              }}
            >
              <option value={sort.id}>
                {columnLabel(sort.id)}
                {columnStatus(sort.id) && ` (${columnStatus(sort.id)})`}
              </option>
              {available.map((column) => (
                <option key={column.id} value={column.id}>
                  {columnLabel(column.id)}
                  {columnStatus(column.id) && ` (${columnStatus(column.id)})`}
                </option>
              ))}
            </select>
            <select
              aria-label={`Direction for ${columnLabel(sort.id)}`}
              className={selectStyle}
              disabled={disabled}
              value={sort.direction}
              onChange={(event) => {
                const direction =
                  event.target.value === "desc" ? "desc" : "asc";
                onChange((current) =>
                  current.map((item) =>
                    item.columnId === sort.id ? { ...item, direction } : item,
                  ),
                );
              }}
            >
              <option value="asc">Ascending</option>
              <option value="desc">Descending</option>
            </select>
            <RemoveRule
              label={`Remove ${columnLabel(sort.id)} sort`}
              disabled={disabled}
              onClick={() =>
                onChange((current) =>
                  current.filter((item) => item.columnId !== sort.id),
                )
              }
            />
          </div>
        )}
      </OrderedList>
      <select
        className={selectStyle}
        aria-label={mode === "export" ? "Add report sort" : "Add sort"}
        value=""
        disabled={disabled || !available.length}
        onChange={(event) => {
          const columnId = event.target.value;
          if (available.some((column) => column.id === columnId))
            onChange((current) =>
              current.some((item) => item.columnId === columnId)
                ? current
                : [...current, { columnId, direction: "asc" }],
            );
        }}
      >
        <option value="">Add sort</option>
        {available.map((column) => (
          <option key={column.id} value={column.id}>
            {columnLabel(column.id)}
          </option>
        ))}
      </select>
    </section>
  );
}

export function GroupRules({
  columns,
  columnLabel,
  columnStatus,
  disabled,
  mode = "table",
  groupBy,
  aggregates,
  onGroupChange,
  onAggregateChange,
}: RuleProps & {
  groupBy: Criteria["groupBy"];
  aggregates: Criteria["aggregates"];
  onGroupChange: (
    change: (groupBy: Criteria["groupBy"]) => Criteria["groupBy"],
  ) => void;
  onAggregateChange: (
    change: (aggregates: Criteria["aggregates"]) => Criteria["aggregates"],
  ) => void;
}) {
  const report = mode === "export";
  const groups = columns.filter(
    (column) => column.groupable && !groupBy.includes(column.id),
  );
  const summaries = columns
    .flatMap((column) =>
      column.aggregateFunctions.map((fn) => ({
        columnId: column.id,
        function: fn,
      })),
    )
    .filter(
      (candidate) =>
        !aggregates.some(
          (item) =>
            item.columnId === candidate.columnId &&
            item.function === candidate.function,
        ),
    );
  const items = groupBy.map((id) => ({
    id,
    label: columnLabel(id) + " group",
  }));
  return (
    <section aria-label="Grouping and summaries" className="min-w-0 space-y-2">
      <h3 className="font-medium">Grouping and summaries</h3>
      <OrderedList
        items={items}
        label="Group priority"
        disabled={disabled}
        onMove={(source, target) =>
          onGroupChange((current) =>
            reorderWithin(
              current,
              (id) => id,
              () => true,
              source,
              target,
            ),
          )
        }
      >
        {(group, handle) => (
          <div className="flex items-center gap-1.5 rounded-md p-1 hover:bg-muted/50">
            {handle}
            <span className="min-w-0 flex-1 break-words text-sm">
              {columnLabel(group.id)}
              {columnStatus(group.id) && (
                <span className="ml-2 text-xs text-muted-foreground">
                  {columnStatus(group.id)}
                </span>
              )}
            </span>
            <RemoveRule
              label={`Remove ${columnLabel(group.id)} group`}
              disabled={disabled}
              onClick={() =>
                onGroupChange((current) =>
                  current.filter((id) => id !== group.id),
                )
              }
            />
          </div>
        )}
      </OrderedList>
      <select
        className={selectStyle}
        aria-label={report ? "Add report group" : "Add group"}
        value=""
        disabled={disabled || !groups.length || (report && groupBy.length >= 8)}
        onChange={(event) => {
          const columnId = event.target.value;
          if (groups.some((column) => column.id === columnId))
            onGroupChange((current) =>
              current.includes(columnId) ? current : [...current, columnId],
            );
        }}
      >
        <option value="">Add group</option>
        {groups.map((column) => (
          <option key={column.id} value={column.id}>
            {columnLabel(column.id)}
          </option>
        ))}
      </select>
      <div className="space-y-2 border-t pt-2">
        {aggregates.map((aggregate) => (
          <div
            key={JSON.stringify(aggregate)}
            className="flex items-center justify-between gap-2 text-sm"
          >
            <span className="min-w-0 break-words">
              {columnLabel(aggregate.columnId)} {aggregate.function}
              {columnStatus(aggregate.columnId) && (
                <span className="ml-2 text-xs text-muted-foreground">
                  {columnStatus(aggregate.columnId)}
                </span>
              )}
            </span>
            <RemoveRule
              label={`Remove ${columnLabel(aggregate.columnId)} ${aggregate.function}`}
              disabled={disabled}
              onClick={() =>
                onAggregateChange((current) =>
                  current.filter(
                    (item) =>
                      item.columnId !== aggregate.columnId ||
                      item.function !== aggregate.function,
                  ),
                )
              }
            />
          </div>
        ))}
        <select
          className={selectStyle}
          aria-label={report ? "Add report summary" : "Add summary"}
          value=""
          disabled={
            disabled || !summaries.length || (report && aggregates.length >= 16)
          }
          onChange={(event) => {
            if (event.target.value === "") return;
            const summary = summaries[Number(event.target.value)];
            if (summary)
              onAggregateChange((current) =>
                current.some(
                  (item) =>
                    item.columnId === summary.columnId &&
                    item.function === summary.function,
                )
                  ? current
                  : [...current, summary],
              );
          }}
        >
          <option value="">Add summary</option>
          {summaries.map((item, index) => (
            <option key={JSON.stringify(item)} value={index}>
              {columnLabel(item.columnId)} {item.function}
            </option>
          ))}
        </select>
      </div>
    </section>
  );
}
