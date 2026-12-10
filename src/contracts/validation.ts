import type { TableLimits, TableProblem } from './types.js'

export const maximumTableLimits: TableLimits = Object.freeze({ pageSize: 5_000, searchLength: 1_000, filterDepth: 5, filterNodes: 100 })

/** Predictable validation failure; messages never echo untrusted payload values. */
export class ContractValidationError extends Error {
  readonly problem: TableProblem
  constructor(path: string, message: string) {
    super(`Invalid table contract at ${path}: ${message}`)
    this.name = 'ContractValidationError'
    this.problem = {
      code: 'validationFailed', status: 422, message: 'The table contract contains invalid fields.', recovery: 'correctInput',
      fieldErrors: { [path]: [message] },
    }
  }
}
export function invalid(path: string, message: string): never { throw new ContractValidationError(path, message) }
export function object(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid(path, 'Expected an object.')
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) invalid(path, 'Expected a plain object.')
  return value as Record<string, unknown>
}
export function shape(value: unknown, required: readonly string[], optional: readonly string[], path: string): Record<string, unknown> {
  const result = object(value, path)
  if (required.some(key => !Object.hasOwn(result, key))) invalid(path, 'A required field is missing.')
  const allowed = new Set([...required, ...optional])
  if (Object.keys(result).some(key => !allowed.has(key))) invalid(path, 'An unexpected field is present.')
  return result
}
export function array(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) invalid(path, 'Expected an array.')
  return value
}
export function string(value: unknown, path: string): string {
  if (typeof value !== 'string') invalid(path, 'Expected a string.')
  return value
}
export function identifier(value: unknown, path: string): string {
  const result = string(value, path)
  if (!result || result.trim() !== result) invalid(path, 'Expected a nonempty unpadded identifier.')
  return result
}
export function boolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') invalid(path, 'Expected a boolean.')
  return value
}
export function integer(value: unknown, min: number, max: number, path: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) invalid(path, 'Expected an integer within the supported bounds.')
  return value
}
export function oneOf<T extends string>(value: unknown, choices: readonly T[], path: string): T {
  if (typeof value !== 'string' || !choices.includes(value as T)) invalid(path, 'The value is not supported.')
  return value as T
}
export function nullableIdentifier(value: unknown, path: string): string | null { return value === null ? null : identifier(value, path) }
export function unique(values: readonly string[], path: string): void {
  if (new Set(values).size !== values.length) invalid(path, 'Duplicate entries are not supported.')
}
/** JS's $ also matches before a final newline; equality makes lexical checks exact. */
export function fullMatch(pattern: RegExp, value: string): boolean { return pattern.exec(value)?.[0] === value }
export function limits(value: unknown, path: string): TableLimits {
  const result = shape(value, Object.keys(maximumTableLimits), [], path)
  for (const key of Object.keys(maximumTableLimits) as (keyof TableLimits)[]) integer(result[key], 1, maximumTableLimits[key], `${path}.${key}`)
  return result as unknown as TableLimits
}
