import type { ColumnDefinition, PageReceipt, QueryResult, TableLimits, TableProblem } from './types.js'
import { comparePayload, decodeCount, numericKinds, scalar } from './scalars.js'
import { aggregate, groupPath, resolveColumn, schema } from './queries.js'
import { booleanShape, notices } from './documents.js'
import { array, boolean, identifier, integer, invalid, limits, maximumTableLimits, nullableIdentifier, object, oneOf, shape, string, unique } from './validation.js'

function json(value: unknown, path: string, ancestors = new Set<object>()): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) invalid(path, 'JSON numbers must be finite.')
    return
  }
  if (typeof value !== 'object') invalid(path, 'Expected a JSON value.')
  if (ancestors.has(value)) invalid(path, 'Cyclic values are not supported.')
  ancestors.add(value)
  if (Array.isArray(value)) value.forEach(item => json(item, path, ancestors))
  else Object.values(object(value, path)).forEach(item => json(item, path, ancestors))
  ancestors.delete(value)
}
export function decodeQueryResult(input: unknown, columns: readonly ColumnDefinition[], constraint: TableLimits = maximumTableLimits): QueryResult {
  const initial = object(input, '$')
  const kind = oneOf(initial.kind, ['rows', 'groups'], '$.kind')
  const result = shape(input, ['kind', 'revision', 'queryFingerprint', 'authorizedTotalCount', 'filteredRowCount', 'offset', 'limit', ...(kind === 'rows' ? ['rows'] : ['groups', 'siblingGroupCount'])], kind === 'rows' ? ['pageReceipt'] : [], '$')
  const authorized = schema(columns), supportedLimits = limits(constraint, '$.limits')
  identifier(result.revision, '$.revision'); identifier(result.queryFingerprint, '$.queryFingerprint')
  const total = decodeCount(result.authorizedTotalCount), filtered = decodeCount(result.filteredRowCount)
  if (BigInt(filtered) > BigInt(total)) invalid('$.filteredRowCount', 'Filtered count cannot exceed the authorized total.')
  integer(result.offset, 0, 2_147_483_647, '$.offset')
  const limit = integer(result.limit, 1, supportedLimits.pageSize, '$.limit')
  if (kind === 'rows') {
    const rows = array(result.rows, '$.rows')
    if (rows.length > limit) invalid('$.rows', 'The result exceeds the page limit.')
    const renderIds = rows.map((item, index) => {
      const p = `$.rows[${index}]`, row = shape(item, ['renderId', 'rowReference', 'values', 'mutationPrecondition', 'permittedActions', 'annotations'], ['selected'], p)
      const id = identifier(row.renderId, `${p}.renderId`)
      nullableIdentifier(row.rowReference, `${p}.rowReference`)
      nullableIdentifier(row.mutationPrecondition, `${p}.mutationPrecondition`)
      booleanShape(row.permittedActions, ['update', 'delete'], `${p}.permittedActions`)
      for (const [key, value] of Object.entries(object(row.values, `${p}.values`))) {
        const column = resolveColumn(key, authorized, `${p}.values`)
        scalar(value, column, `${p}.values`)
      }
      object(row.annotations, `${p}.annotations`)
      json(row.annotations, `${p}.annotations`)
      if (Object.hasOwn(row, 'selected')) boolean(row.selected, `${p}.selected`)
      return id
    })
    unique(renderIds, '$.rows')
    if (Object.hasOwn(result, 'pageReceipt')) {
      decodePageReceipt(result.pageReceipt, '$.pageReceipt')
    }
  } else {
    decodeCount(result.siblingGroupCount)
    const groups = array(result.groups, '$.groups')
    if (groups.length > limit) invalid('$.groups', 'The result exceeds the page limit.')
    const keys = groups.map((item, index) => {
      const p = `$.groups[${index}]`, group = shape(item, ['key', 'path', 'matchingCount', 'aggregates', 'hasChildren'], [], p)
      const key = identifier(group.key, `${p}.key`)
      groupPath(group.path, authorized, `${p}.path`)
      decodeCount(group.matchingCount)
      boolean(group.hasChildren, `${p}.hasChildren`)
      const aggregateKeys = array(group.aggregates, `${p}.aggregates`).map((item, index) => {
        const a = `${p}.aggregates[${index}]`, spec = aggregate(item, authorized, a, true)
        const data = object(item, a), column = resolveColumn(spec.columnId, authorized, `${a}.columnId`)
        const value = scalar(data.value, undefined, `${a}.value`)
        if (spec.function === 'count') {
          if (value.kind !== 'bigint') invalid(`${a}.value`, 'A count aggregate requires an exact bigint scalar.')
          decodeCount(value.value)
        } else if (value.kind !== 'null') {
          if ((spec.function === 'min' || spec.function === 'max') && value.kind !== column.kind) invalid(`${a}.value`, 'An extrema aggregate must retain the column kind.')
          if ((spec.function === 'sum' || spec.function === 'average') && !numericKinds.includes(value.kind)) invalid(`${a}.value`, 'A numeric aggregate requires a numeric scalar.')
        }
        return JSON.stringify([spec.columnId, spec.function])
      })
      unique(aggregateKeys, `${p}.aggregates`)
      return key
    })
    unique(keys, '$.groups')
  }
  return input as QueryResult
}

const failures = {
  accessDenied: [403, 'reauthenticate'], staleSnapshot: [409, 'refresh'], staleEvidence: [409, 'refresh'],
  expiredEvidence: [410, 'refresh'], preconditionFailed: [412, 'reload'], validationFailed: [422, 'correctInput'],
  unsupportedOperation: [422, 'correctInput'], preconditionRequired: [428, 'reload'],
} as const

/** The same closed receipt shape is used on query and renewal responses. */
export function decodePageReceipt(input: unknown, path = '$'): PageReceipt {
  const receipt = shape(input, ['token', 'boundaryId', 'expiresAt'], [], path)
  identifier(receipt.token, path + '.token'); identifier(receipt.boundaryId, path + '.boundaryId')
  scalar({ kind: 'offsetDateTime', value: receipt.expiresAt }, undefined, path + '.expiresAt')
  return input as PageReceipt
}

/** Compare decoded expiries without losing the server's seven-digit fractional precision. */
export function comparePageReceiptExpiry(left: PageReceipt, right: PageReceipt): number {
  return comparePayload(left.expiresAt, right.expiresAt, 'offsetDateTime')
}

export function decodeProblem(input: unknown): TableProblem {
  const result = shape(input, ['status', 'code', 'message', 'recovery'], ['fieldErrors', 'notices'], '$')
  const code = oneOf(result.code, Object.keys(failures) as (keyof typeof failures)[], '$.code')
  const [status, recovery] = failures[code]
  if (result.status !== status || result.recovery !== recovery) invalid('$', 'Status and recovery must agree with the problem code.')
  if (!string(result.message, '$.message').trim()) invalid('$.message', 'A problem requires a message.')
  if (Object.hasOwn(result, 'fieldErrors')) {
    for (const [key, messages] of Object.entries(object(result.fieldErrors, '$.fieldErrors'))) {
      identifier(key, '$.fieldErrors')
      array(messages, '$.fieldErrors.messages').forEach(message => string(message, '$.fieldErrors.message'))
    }
  }
  if (Object.hasOwn(result, 'notices')) notices(result.notices, '$.notices')
  return input as TableProblem
}
