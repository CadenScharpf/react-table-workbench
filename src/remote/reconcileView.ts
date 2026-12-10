import { decodeFilter, decodeWorkingView, type Filter, type TableBootstrap, type WorkingView } from '../contracts/index.js'

/** Reconcile the current draft view without reapplying the server's older working/default document. */
export function reconcileRemoteView(saved: WorkingView, bootstrap: TableBootstrap): WorkingView {
  const { definition, baseline } = bootstrap, policy = definition.capabilities
  const columns = new Map(definition.columns.map(column => [column.id, column]))
  const defaults = new Map(baseline.columns.map(column => [column.id, column]))
  const requested = new Map(saved.columns.filter(column => columns.has(column.id)).map(column => [column.id, column]))
  const order = policy.columnReordering ? [...new Set([...requested.keys(), ...defaults.keys()])] : [...defaults.keys()]
  const validFilter = (filter: Filter | null): boolean => {
    if (!filter) return false
    try { decodeFilter(filter, definition.columns, definition.limits); return true } catch { return false }
  }
  const result: WorkingView = { ...saved,
    columns: order.map(id => {
      const base = defaults.get(id)!, candidate = requested.get(id) ?? base
      return { id, visible: policy.columnVisibility ? candidate.visible : base.visible,
        width: policy.columnSizing ? candidate.width : base.width, alias: policy.columnRenaming ? candidate.alias : base.alias,
        pin: policy.columnPinning ? candidate.pin : base.pin }
    }),
    sorts: policy.sorting ? saved.sorts.filter(sort => columns.get(sort.columnId)?.sortable) : [],
    groupBy: policy.grouping ? saved.groupBy.filter(id => columns.get(id)?.groupable) : [],
    aggregates: policy.grouping ? saved.aggregates.filter(value => columns.get(value.columnId)?.aggregateFunctions.includes(value.function)) : [],
    columnFilters: policy.filtering ? saved.columnFilters.filter(validFilter) : [],
    advancedFilter: policy.filtering && validFilter(saved.advancedFilter) ? saved.advancedFilter : null,
    globalSearch: policy.filtering && saved.globalSearch.length <= definition.limits.searchLength ? saved.globalSearch : baseline.globalSearch,
    pageSize: saved.pageSize <= definition.limits.pageSize ? saved.pageSize : baseline.pageSize,
  }
  try { return decodeWorkingView(result, definition.columns, definition.limits) } catch {
    return decodeWorkingView({ ...result, sorts: baseline.sorts, groupBy: baseline.groupBy, aggregates: baseline.aggregates,
      globalSearch: baseline.globalSearch, columnFilters: baseline.columnFilters, advancedFilter: baseline.advancedFilter }, definition.columns, definition.limits)
  }
}
