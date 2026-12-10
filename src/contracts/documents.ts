import type { ColumnDefinition, ExportTemplate, Notice, TableBootstrap, TableDefinition, TableLimits, WorkingView } from './types.js'
import { columnDefinition } from './scalars.js'
import { criteria, criteriaKeys, resolveColumn, schema } from './queries.js'
import { array, boolean, identifier, integer, invalid, limits, maximumTableLimits, nullableIdentifier, oneOf, shape, string, unique } from './validation.js'

function width(input: unknown, path: string): void {
  if (input !== null && (typeof input !== 'number' || !Number.isFinite(input) || input <= 0)) invalid(path, 'Width must be null or a finite positive number.')
}
export function workingView(input: unknown, columns: readonly ColumnDefinition[], constraint: TableLimits, path: string): WorkingView {
  const result = shape(input, ['version', 'columns', 'pageSize', ...criteriaKeys], [], path)
  if (result.version !== 1) invalid(`${path}.version`, 'The working-view version is unsupported.')
  const authorized = schema(columns)
  const ids = array(result.columns, `${path}.columns`).map((item, index) => {
    const p = `${path}.columns[${index}]`, column = shape(item, ['id', 'visible', 'width', 'alias', 'pin'], [], p)
    const definition = resolveColumn(column.id, authorized, `${p}.id`)
    boolean(column.visible, `${p}.visible`)
    width(column.width, `${p}.width`)
    if (column.alias !== null) string(column.alias, `${p}.alias`)
    if (column.pin !== null) oneOf(column.pin, ['left', 'right'], `${p}.pin`)
    return definition.id
  })
  unique(ids, `${path}.columns`)
  integer(result.pageSize, 1, constraint.pageSize, `${path}.pageSize`)
  criteria(result, authorized, constraint, path)
  return input as WorkingView
}
export function decodeWorkingView(input: unknown, columns: readonly ColumnDefinition[], constraint: TableLimits = maximumTableLimits): WorkingView {
  return workingView(input, columns, limits(constraint, '$.limits'), '$')
}
export function decodeExportTemplate(input: unknown, columns: readonly ColumnDefinition[], constraint: TableLimits = maximumTableLimits): ExportTemplate {
  const result = shape(input, ['version', 'columns', 'rowScope', 'format', 'layout', ...criteriaKeys], [], '$')
  if (result.version !== 1) invalid('$.version', 'The export-template version is unsupported.')
  const authorized = schema(columns), supportedLimits = limits(constraint, '$.limits')
  const ids = array(result.columns, '$.columns').map((item, index) => {
    const p = `$.columns[${index}]`, column = shape(item, ['id', 'title', 'width'], [], p)
    const definition = resolveColumn(column.id, authorized, `${p}.id`)
    width(column.width, `${p}.width`)
    if (column.title !== null) string(column.title, `${p}.title`)
    return definition.id
  })
  if (!ids.length) invalid('$.columns', 'An export template requires at least one column.')
  unique(ids, '$.columns')
  oneOf(result.rowScope, ['all', 'visible', 'selected'], '$.rowScope')
  oneOf(result.format, ['csv', 'xlsx', 'pdf', 'clipboard'], '$.format')
  const layout = shape(result.layout, ['orientation'], [], '$.layout')
  oneOf(layout.orientation, ['portrait', 'landscape'], '$.layout.orientation')
  criteria(result, authorized, supportedLimits, '$')
  return input as ExportTemplate
}
export function booleanShape(input: unknown, fields: readonly string[], path: string): void {
  const result = shape(input, fields, [], path)
  for (const key of fields) boolean(result[key], `${path}.${key}`)
}
function definition(input: unknown, path: string): TableDefinition {
  const result = shape(input, ['id', 'title', 'columns', 'identityVersion', 'configuredLoadingMode', 'effectiveLoadingMode', 'comparisonProfiles', 'permissions', 'capabilities', 'operationSupport', 'limits'], [], path)
  identifier(result.id, `${path}.id`); string(result.title, `${path}.title`)
  const columns = array(result.columns, `${path}.columns`).map((column, index) => columnDefinition(column, `${path}.columns[${index}]`))
  schema(columns)
  nullableIdentifier(result.identityVersion, `${path}.identityVersion`)
  oneOf(result.configuredLoadingMode, ['server', 'client'], `${path}.configuredLoadingMode`)
  oneOf(result.effectiveLoadingMode, ['server', 'client'], `${path}.effectiveLoadingMode`)
  unique(array(result.comparisonProfiles, `${path}.comparisonProfiles`).map(value => identifier(value, `${path}.comparisonProfiles`)), `${path}.comparisonProfiles`)
  booleanShape(result.permissions, ['read', 'create', 'update', 'delete'], `${path}.permissions`)
  booleanShape(result.capabilities, ['selection', 'filtering', 'sorting', 'grouping', 'export', 'columnPinning', 'columnReordering', 'columnRenaming', 'columnVisibility', 'columnSizing'], `${path}.capabilities`)
  booleanShape(result.operationSupport, ['selectionSupported', 'exportSupported'], `${path}.operationSupport`)
  limits(result.limits, `${path}.limits`)
  return input as TableDefinition
}
export function decodeTableDefinition(input: unknown): TableDefinition { return definition(input, '$') }
export function notices(input: unknown, path: string): readonly Notice[] {
  const values = array(input, path)
  values.forEach((item, index) => {
    const p = `${path}[${index}]`, notice = shape(item, ['code', 'message'], [], p)
    identifier(notice.code, `${p}.code`)
    if (!string(notice.message, `${p}.message`).trim()) invalid(`${p}.message`, 'A notice requires a message.')
  })
  return values as unknown as readonly Notice[]
}
export function decodeTableBootstrap(input: unknown): TableBootstrap {
  const result = shape(input, ['definition', 'baseline', 'working', 'revision', 'notices'], [], '$')
  const table = definition(result.definition, '$.definition')
  workingView(result.baseline, table.columns, table.limits, '$.baseline')
  const working = shape(result.working, ['view', 'sourceSavedViewId', 'revision', 'origin', 'unknownVersionRetained'], [], '$.working')
  workingView(working.view, table.columns, table.limits, '$.working.view')
  nullableIdentifier(working.sourceSavedViewId, '$.working.sourceSavedViewId')
  nullableIdentifier(working.revision, '$.working.revision')
  oneOf(working.origin, ['working', 'shared', 'base'], '$.working.origin')
  boolean(working.unknownVersionRetained, '$.working.unknownVersionRetained')
  identifier(result.revision, '$.revision')
  notices(result.notices, '$.notices')
  return input as TableBootstrap
}
