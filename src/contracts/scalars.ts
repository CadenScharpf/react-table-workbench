import type { AggregateFunction, ColumnDefinition, ColumnKind, Count, FilterOperator, Revision, Scalar } from './types.js'
import { array, boolean, fullMatch, identifier, integer, invalid, nullableIdentifier, object, oneOf, shape, string, unique } from './validation.js'

const kinds: readonly ColumnKind[] = ['text', 'boolean', 'integer', 'bigint', 'decimal', 'date', 'time', 'localDateTime', 'offsetDateTime', 'binary', 'unsupported']
const comparisons: readonly FilterOperator[] = ['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'between', 'in', 'notIn', 'isNull', 'isNotNull']
const booleanOperators: readonly FilterOperator[] = ['eq', 'ne', 'in', 'notIn', 'isNull', 'isNotNull']
const textOperators: readonly FilterOperator[] = [...comparisons, 'contains', 'startsWith', 'endsWith']
export const numericKinds: readonly ColumnKind[] = ['integer', 'bigint', 'decimal']
export const temporalKinds: readonly ColumnKind[] = ['date', 'time', 'localDateTime', 'offsetDateTime']
const ticksPerSecond = 10_000_000n
const ticksPerDay = 86_400n * ticksPerSecond

export function decodeCount(input: unknown): Count {
  const value = string(input, '$')
  if (!fullMatch(/^(0|[1-9][0-9]*)$/, value)) invalid('$', 'Expected an exact nonnegative base-10 count without leading zeroes.')
  return value
}
export function decodeRevision(input: unknown): Revision { return identifier(input, '$') }
function leap(year: number): boolean { return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) }
function dateDays(value: string, path: string): number {
  if (!fullMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/, value)) invalid(path, 'Expected a Gregorian date.')
  const year = Number(value.slice(0, 4)), month = Number(value.slice(5, 7)), day = Number(value.slice(8, 10))
  const lengths = [31, leap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > lengths[month - 1]) invalid(path, 'Expected a valid Gregorian date.')
  const priorYear = year - 1
  return priorYear * 365 + Math.floor(priorYear / 4) - Math.floor(priorYear / 100) + Math.floor(priorYear / 400)
    + lengths.slice(0, month - 1).reduce((sum, length) => sum + length, 0) + day - 1
}
function timeTicks(value: string, path: string, scale = 7): bigint {
  if (!fullMatch(/^[0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]{1,7})?)?$/, value)) invalid(path, 'Expected a local time with up to seven fractional digits.')
  const hours = Number(value.slice(0, 2)), minutes = Number(value.slice(3, 5)), seconds = value.length >= 8 ? Number(value.slice(6, 8)) : 0
  const fraction = value.includes('.') ? value.slice(9) : ''
  if (hours > 23 || minutes > 59 || seconds > 59 || fraction.length > scale) invalid(path, 'Time or source fractional precision is invalid.')
  return BigInt(hours * 3600 + minutes * 60 + seconds) * ticksPerSecond + BigInt(fraction.padEnd(7, '0'))
}
/** Exact seven-digit ticks from Gregorian year one, never browser timezone conversion. */
function temporalTicks(value: string, kind: ColumnKind, path: string, scale = 7): bigint {
  if (kind === 'date') return BigInt(dateDays(value, path)) * ticksPerDay
  if (kind === 'time') return timeTicks(value, path, scale)
  if (value[10] !== 'T') invalid(path, 'Expected a date and time separated by T.')
  const day = BigInt(dateDays(value.slice(0, 10), path))
  if (kind === 'localDateTime') return day * ticksPerDay + timeTicks(value.slice(11), path, scale)
  const offsetMatch = /(Z|[+-][0-9]{2}:[0-9]{2})$/.exec(value)
  if (!offsetMatch || offsetMatch.index + offsetMatch[0].length !== value.length) invalid(path, 'Expected an explicit valid date-time offset.')
  const offset = offsetMatch[0]
  let minutes = 0
  if (offset !== 'Z') {
    const hours = Number(offset.slice(1, 3)), remainder = Number(offset.slice(4, 6))
    if (hours > 14 || remainder > 59 || (hours === 14 && remainder !== 0)) invalid(path, 'Offset exceeds the supported range.')
    minutes = (hours * 60 + remainder) * (offset[0] === '-' ? -1 : 1)
  }
  const result = day * ticksPerDay + timeTicks(value.slice(11, offsetMatch.index), path, scale) - BigInt(minutes) * 60n * ticksPerSecond
  const upper = BigInt(dateDays('9999-12-31', path) + 1) * ticksPerDay
  if (result < 0n || result >= upper) invalid(path, 'The UTC date is outside years 0001 through 9999.')
  return result
}
function decimalParts(value: string): { coefficient: bigint; scale: number } {
  const dot = value.indexOf('.')
  return { coefficient: BigInt(value.replace('.', '')), scale: dot === -1 ? 0 : value.length - dot - 1 }
}
/** Comparison only for source-independent ordered kinds; text order is host-owned. */
export function comparePayload(left: number | string, right: number | string, kind: ColumnKind): number {
  let a: bigint, b: bigint
  if (kind === 'decimal') {
    const x = decimalParts(left as string), y = decimalParts(right as string), scale = Math.max(x.scale, y.scale)
    a = x.coefficient * 10n ** BigInt(scale - x.scale)
    b = y.coefficient * 10n ** BigInt(scale - y.scale)
  } else if (numericKinds.includes(kind)) {
    a = BigInt(left); b = BigInt(right)
  } else if (temporalKinds.includes(kind)) {
    a = temporalTicks(left as string, kind, '$'); b = temporalTicks(right as string, kind, '$')
  } else return 0
  return a < b ? -1 : a > b ? 1 : 0
}
function canonicalBase64(value: string): boolean {
  if (!fullMatch(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/, value)) return false
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  if (value.endsWith('==')) return (alphabet.indexOf(value[value.length - 3]) & 15) === 0
  if (value.endsWith('=')) return (alphabet.indexOf(value[value.length - 2]) & 3) === 0
  return true
}
export function scalar(input: unknown, column: ColumnDefinition | undefined, path: string): Scalar {
  const initial = object(input, path)
  if (initial.kind === 'null') {
    shape(input, ['kind'], [], path)
    if (column && !column.nullable) invalid(path, 'The field is not nullable.')
    return input as Scalar
  }
  const kind = oneOf(initial.kind, kinds, `${path}.kind`)
  const result = shape(input, kind === 'unsupported' ? ['kind', 'value', 'reason'] : ['kind', 'value'], [], path)
  if (column && column.kind !== kind) invalid(path, 'The scalar kind does not match the column.')
  const valuePath = `${path}.value`
  if (kind === 'integer') integer(result.value, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, valuePath)
  else if (kind === 'boolean') boolean(result.value, valuePath)
  else {
    const value = string(result.value, valuePath)
    if (kind === 'bigint' && !fullMatch(/^-?[0-9]+$/, value)) invalid(valuePath, 'Expected an exact signed integer string.')
    if (kind === 'decimal') {
      if (!fullMatch(/^-?[0-9]+(?:\.[0-9]+)?$/, value)) invalid(valuePath, 'Expected an exact decimal string without an exponent.')
      const [whole, fraction = ''] = value.replace(/^-/, '').split('.')
      if (column?.scale !== undefined && fraction.length > column.scale) invalid(valuePath, 'The value exceeds source scale.')
      if (column?.precision !== undefined && whole.replace(/^0+/, '').length > column.precision - (column.scale ?? 0)) invalid(valuePath, 'The value exceeds source precision.')
    }
    if (kind === 'text' && column?.maxLength !== undefined && value.length > column.maxLength) invalid(valuePath, 'The value exceeds source length.')
    if (temporalKinds.includes(kind)) temporalTicks(value, kind, valuePath, column?.scale)
    if (kind === 'binary' && !canonicalBase64(value)) invalid(valuePath, 'Expected canonical base64.')
    if (kind === 'unsupported') oneOf(result.reason, ['unsupportedType', 'nonFinite', 'outOfRange'], `${path}.reason`)
  }
  if (column && (numericKinds.includes(kind) || temporalKinds.includes(kind))) {
    const value = result.value as number | string
    if (column.minimum !== undefined && comparePayload(value, column.minimum, kind) < 0) invalid(valuePath, 'The value is below the source minimum.')
    if (column.maximum !== undefined && comparePayload(value, column.maximum, kind) > 0) invalid(valuePath, 'The value exceeds the source maximum.')
  }
  return input as Scalar
}
export function decodeScalar(input: unknown, column?: ColumnDefinition): Scalar {
  return scalar(input, column === undefined ? undefined : columnDefinition(column, '$.column'), '$')
}
export function supportedOperators(kind: ColumnKind): readonly FilterOperator[] {
  return kind === 'text' ? textOperators : kind === 'boolean' ? booleanOperators : kind === 'binary' || kind === 'unsupported' ? [] : comparisons
}
export function supportedAggregates(kind: ColumnKind): readonly AggregateFunction[] {
  return numericKinds.includes(kind) ? ['count', 'sum', 'average', 'min', 'max'] : kind === 'text' || temporalKinds.includes(kind) ? ['count', 'min', 'max'] : ['count']
}
export function columnDefinition(input: unknown, path: string): ColumnDefinition {
  const result = shape(input, ['id', 'title', 'kind', 'nullable', 'filterOperators', 'aggregateFunctions', 'sortable', 'groupable', 'searchable', 'editable', 'filterValuesSupported', 'comparisonProfileId'], ['field', 'maxLength', 'precision', 'scale', 'minimum', 'maximum'], path)
  identifier(result.id, `${path}.id`); string(result.title, `${path}.title`)
  if (Object.hasOwn(result, 'field')) identifier(result.field, `${path}.field`)
  const kind = oneOf(result.kind, kinds, `${path}.kind`)
  for (const field of ['nullable', 'sortable', 'groupable', 'searchable', 'editable', 'filterValuesSupported']) boolean(result[field], `${path}.${field}`)
  nullableIdentifier(result.comparisonProfileId, `${path}.comparisonProfileId`)
  const operators = array(result.filterOperators, `${path}.filterOperators`).map(value => oneOf(value, supportedOperators(kind), `${path}.filterOperators`))
  unique(operators, `${path}.filterOperators`)
  unique(array(result.aggregateFunctions, `${path}.aggregateFunctions`).map(value => oneOf(value, supportedAggregates(kind), `${path}.aggregateFunctions`)), `${path}.aggregateFunctions`)
  if (result.searchable && kind !== 'text') invalid(path, 'Only text fields support global search.')
  if (kind === 'binary' || kind === 'unsupported') {
    if (['sortable', 'groupable', 'searchable', 'editable', 'filterValuesSupported'].some(field => result[field])) invalid(path, 'Display-only fields cannot advertise data operations.')
  }
  if (Object.hasOwn(result, 'maxLength')) {
    if (kind !== 'text') invalid(path, 'Length is supported only for text fields.')
    integer(result.maxLength, 0, 2_147_483_647, `${path}.maxLength`)
  }
  if (kind === 'decimal' && Object.hasOwn(result, 'precision') !== Object.hasOwn(result, 'scale')) invalid(path, 'Decimal source precision and scale must be supplied together.')
  if (Object.hasOwn(result, 'precision')) {
    if (kind !== 'decimal') invalid(path, 'Precision is supported only for decimal fields.')
    integer(result.precision, 1, 38, `${path}.precision`)
  }
  if (Object.hasOwn(result, 'scale')) {
    if (kind !== 'decimal' && !['time', 'localDateTime', 'offsetDateTime'].includes(kind)) invalid(path, 'Scale is not supported for this field kind.')
    integer(result.scale, 0, kind === 'decimal' ? (result.precision as number | undefined) ?? 38 : 7, `${path}.scale`)
  }
  const metadata = result as unknown as ColumnDefinition
  const unbounded = { ...metadata, minimum: undefined, maximum: undefined }
  for (const bound of ['minimum', 'maximum']) {
    if (Object.hasOwn(result, bound)) {
      if (!numericKinds.includes(kind) && !temporalKinds.includes(kind)) invalid(path, 'Source ranges require a numeric or temporal kind.')
      scalar({ kind, value: result[bound] }, unbounded, `${path}.${bound}`)
    }
  }
  if (metadata.minimum !== undefined && metadata.maximum !== undefined && comparePayload(metadata.minimum, metadata.maximum, kind) > 0) invalid(path, 'The source range is inverted.')
  return metadata
}
export function decodeColumn(input: unknown): ColumnDefinition { return columnDefinition(input, '$') }
