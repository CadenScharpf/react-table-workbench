import { type ColumnDefinition, type ComparableScalar, type Filter, type FilterOperator, type Predicate } from '../contracts/index.js'
import { inputScalar } from './ScalarInput.js'

type InputValue = { text: string; blank?: boolean }
export type DraftPredicate = { kind: 'predicate'; columnId: string; operator: FilterOperator; values: InputValue[] }
export type DraftFilter = DraftPredicate | { kind: 'and' | 'or'; children: DraftFilter[] }

const initialText = (column: ColumnDefinition) => column.kind === 'date' ? '2000-01-01' :
  column.kind === 'localDateTime' ? '2000-01-01T00:00' : column.kind === 'time' ? '00:00:00' :
    column.kind === 'offsetDateTime' ? '2000-01-01T00:00:00+00:00' : column.kind === 'boolean' ? 'true' :
      ['integer', 'bigint', 'decimal'].includes(column.kind) ? '0' : ''
export function predicateValues(filter: Predicate) {
  if (filter.operator === 'in' || filter.operator === 'notIn') return filter.values
  if (filter.operator === 'between') return [filter.lower, filter.upper]
  if (filter.operator === 'isNull' || filter.operator === 'isNotNull') return []
  if (!filter.value) throw new Error('A filter value is required.')
  return [filter.value]
}
export function draftFilter(filter: Filter): DraftFilter {
  return filter.kind === 'predicate' ? { kind: 'predicate', columnId: filter.columnId, operator: filter.operator,
    values: predicateValues(filter).map(value => value.kind === 'null' ? { text: '', blank: true } : { text: String(value.value) }) } :
    { kind: filter.kind, children: filter.children.map(draftFilter) }
}
export function changeOperator(column: ColumnDefinition, operator: FilterOperator, existing: InputValue[] = []): DraftPredicate {
  const values = operator === 'in' || operator === 'notIn' ? existing :
    Array.from({ length: operator === 'isNull' || operator === 'isNotNull' ? 0 : operator === 'between' ? 2 : 1 },
      (_, index) => existing[index] && !existing[index].blank ? existing[index]! : { text: initialText(column) })
  return { kind: 'predicate', columnId: column.id, operator, values }
}
export function newPredicate(column: ColumnDefinition): DraftPredicate {
  return changeOperator(column, column.filterOperators.includes('isNotNull') ? 'isNotNull' : column.filterOperators[0]!)
}
export function addValue(column: ColumnDefinition) { return { text: initialText(column) } }
function comparable(text: string, column: ColumnDefinition): ComparableScalar {
  const value = inputScalar(text, column, false)
  if (value.kind === 'null' || value.kind === 'binary' || value.kind === 'unsupported') throw new Error('A comparable value is required.')
  return value
}
export function parsePredicate(draft: DraftPredicate, columns: ReadonlyMap<string, ColumnDefinition>): Predicate {
  const column = columns.get(draft.columnId)
  if (!column || !column.filterOperators.includes(draft.operator)) throw new Error('The column or rule is unavailable.')
  const identity = { kind: 'predicate' as const, columnId: column.id }
  switch (draft.operator) {
    case 'isNull': case 'isNotNull': return { ...identity, operator: draft.operator }
    case 'in': case 'notIn': return { ...identity, operator: draft.operator,
      values: draft.values.map(value => value.blank ? { kind: 'null' } : comparable(value.text, column)) }
    case 'between': return { ...identity, operator: 'between', lower: comparable(draft.values[0]!.text, column), upper: comparable(draft.values[1]!.text, column) }
    default: return { ...identity, operator: draft.operator, value: comparable(draft.values[0]!.text, column) }
  }
}
export function parseFilter(draft: DraftFilter, columns: ReadonlyMap<string, ColumnDefinition>): Filter {
  return draft.kind === 'predicate' ? parsePredicate(draft, columns) : { kind: draft.kind, children: draft.children.map(child => parseFilter(child, columns)) }
}
export function countNodes(draft: DraftFilter | null): number {
  return draft ? 1 + (draft.kind === 'predicate' ? 0 : draft.children.reduce((sum, child) => sum + countNodes(child), 0)) : 0
}
