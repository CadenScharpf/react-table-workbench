import type { Aggregate, ColumnDefinition, Filter, GroupPathElement, Predicate, TableLimits, TableQuery, ViewCriteria } from './types.js'
import { columnDefinition, comparePayload, scalar } from './scalars.js'
import { array, identifier, integer, invalid, limits, maximumTableLimits, object, oneOf, shape, string, unique } from './validation.js'

export type Schema = ReadonlyMap<string, ColumnDefinition>
export function schema(columns: readonly ColumnDefinition[]): Schema {
  const checked = array(columns, '$.columns').map((column, index) => columnDefinition(column, `$.columns[${index}]`))
  unique(checked.map(column => column.id), '$.columns')
  return new Map(checked.map(column => [column.id, column]))
}
export function resolveColumn(value: unknown, columns: Schema, path: string): ColumnDefinition {
  const column = columns.get(identifier(value, path))
  if (!column) invalid(path, 'The column is not in the authorized schema.')
  return column
}
interface FilterBudget { nodes: number; readonly limits: TableLimits }
function filter(input: unknown, columns: Schema, path: string, budget: FilterBudget, depth: number): Filter {
  if (++budget.nodes > budget.limits.filterNodes || depth > budget.limits.filterDepth) invalid(path, 'Filter limits have been exceeded.')
  const result = object(input, path)
  if (result.kind === 'and' || result.kind === 'or') {
    shape(input, ['kind', 'children'], [], path)
    const children = array(result.children, `${path}.children`)
    if (!children.length) invalid(path, 'Filter groups must not be empty.')
    children.forEach((child, index) => filter(child, columns, `${path}.children[${index}]`, budget, depth + 1))
  } else {
    oneOf(result.kind, ['predicate'], `${path}.kind`)
    const column = resolveColumn(result.columnId, columns, `${path}.columnId`)
    const operator = oneOf(result.operator, column.filterOperators, `${path}.operator`)
    const operandKeys = operator === 'between' ? ['lower', 'upper'] : operator === 'in' || operator === 'notIn' ? ['values'] : operator === 'isNull' || operator === 'isNotNull' ? [] : ['value']
    shape(input, ['kind', 'columnId', 'operator', ...operandKeys], [], path)
    const operand = (value: unknown, valuePath: string, allowNull: boolean) => {
      const decoded = scalar(value, column, valuePath)
      if (decoded.kind === 'null' && !allowNull) invalid(valuePath, 'Use null predicates or set membership for null operands.')
      return decoded
    }
    if (operator === 'in' || operator === 'notIn') {
      const values = array(result.values, `${path}.values`)
      if (values.length > 1000) invalid(path, 'Set filters support at most 1,000 elements.')
      values.forEach((value, index) => operand(value, `${path}.values[${index}]`, true))
    } else if (operator === 'between') {
      const lower = operand(result.lower, `${path}.lower`, false), upper = operand(result.upper, `${path}.upper`, false)
      if (comparePayload(lower.value as number | string, upper.value as number | string, column.kind) > 0) invalid(path, 'The inclusive range is inverted.')
    } else if (operandKeys.length) operand(result.value, `${path}.value`, false)
  }
  return input as Filter
}
export function decodeFilter(input: unknown, columns: readonly ColumnDefinition[], constraint: TableLimits = maximumTableLimits): Filter {
  return filter(input, schema(columns), '$', { nodes: 0, limits: limits(constraint, '$.limits') }, 1)
}
export function aggregate(input: unknown, columns: Schema, path: string, withValue = false): Aggregate {
  const result = shape(input, withValue ? ['columnId', 'function', 'value'] : ['columnId', 'function'], [], path)
  const column = resolveColumn(result.columnId, columns, `${path}.columnId`)
  oneOf(result.function, column.aggregateFunctions, `${path}.function`)
  return result as unknown as Aggregate
}
export const criteriaKeys = ['sorts', 'groupBy', 'aggregates', 'globalSearch', 'columnFilters', 'advancedFilter'] as const
export function criteria(result: Record<string, unknown>, columns: Schema, constraint: TableLimits, path: string): ViewCriteria {
  const sorts = array(result.sorts, `${path}.sorts`)
  const sortIds = sorts.map((item, index) => {
    const p = `${path}.sorts[${index}]`, sort = shape(item, ['columnId', 'direction'], [], p)
    const column = resolveColumn(sort.columnId, columns, `${p}.columnId`)
    if (!column.sortable) invalid(p, 'The column cannot be sorted.')
    oneOf(sort.direction, ['asc', 'desc'], `${p}.direction`)
    return column.id
  })
  unique(sortIds, `${path}.sorts`)
  const groupIds = array(result.groupBy, `${path}.groupBy`).map((id, index) => {
    const column = resolveColumn(id, columns, `${path}.groupBy[${index}]`)
    if (!column.groupable) invalid(`${path}.groupBy`, 'The column cannot be grouped.')
    return column.id
  })
  unique(groupIds, `${path}.groupBy`)
  const aggregateKeys = array(result.aggregates, `${path}.aggregates`).map((item, index) => {
    const value = aggregate(item, columns, `${path}.aggregates[${index}]`)
    return JSON.stringify([value.columnId, value.function])
  })
  unique(aggregateKeys, `${path}.aggregates`)
  if (string(result.globalSearch, `${path}.globalSearch`).length > constraint.searchLength) invalid(`${path}.globalSearch`, 'Search exceeds the supported length.')
  const budget = { nodes: 0, limits: constraint }
  array(result.columnFilters, `${path}.columnFilters`).forEach((item, index) => {
    const p = `${path}.columnFilters[${index}]`
    if (filter(item, columns, p, budget, 1).kind !== 'predicate') invalid(p, 'Column filters must be predicates.')
  })
  if (result.advancedFilter !== null) filter(result.advancedFilter, columns, `${path}.advancedFilter`, budget, 1)
  return result as unknown as ViewCriteria
}
export function groupPath(input: unknown, columns: Schema, path: string, groupBy?: readonly string[]): readonly GroupPathElement[] {
  const parts = array(input, path)
  const ids = parts.map((item, index) => {
    const p = `${path}[${index}]`, part = shape(item, ['columnId', 'value'], [], p)
    const column = resolveColumn(part.columnId, columns, `${p}.columnId`)
    if (!column.groupable) invalid(p, 'The column cannot be grouped.')
    if (groupBy && groupBy[index] !== column.id) invalid(p, 'The group path must be a prefix of the grouping columns.')
    scalar(part.value, column, `${p}.value`)
    return column.id
  })
  unique(ids, path)
  return parts as unknown as readonly GroupPathElement[]
}
export function decodeTableQuery(input: unknown, columns: readonly ColumnDefinition[], constraint: TableLimits = maximumTableLimits): TableQuery {
  const result = shape(input, ['revision', 'context', 'offset', 'limit', 'groupPath', ...criteriaKeys], ['selectionHandle'], '$')
  const supportedLimits = limits(constraint, '$.limits'), authorized = schema(columns)
  identifier(result.revision, '$.revision')
  const context = object(result.context, '$.context')
  for (const [key, value] of Object.entries(context)) {
    identifier(key, '$.context')
    scalar(value, undefined, '$.context.value')
  }
  integer(result.offset, 0, 2_147_483_647, '$.offset')
  integer(result.limit, 1, supportedLimits.pageSize, '$.limit')
  const parsed = criteria(result, authorized, supportedLimits, '$')
  groupPath(result.groupPath, authorized, '$.groupPath', parsed.groupBy)
  if (Object.hasOwn(result, 'selectionHandle')) identifier(result.selectionHandle, '$.selectionHandle')
  return input as TableQuery
}

/** Narrowing helper for consumers traversing the closed filter union. */
export function isPredicate(value: Filter): value is Predicate { return value.kind === 'predicate' }
