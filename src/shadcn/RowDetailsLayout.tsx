import { useEffect, type ReactNode } from 'react'
import type { ColumnDefinition, Scalar, TableDefinition } from '../contracts/index.js'
import { formatRemoteValue } from '../remote/formatRemoteValue.js'

export interface RowDetailsField {
  readonly column: ColumnDefinition
  readonly value: Scalar | undefined
  readonly formatted: ReactNode
}

export interface RowDetailsContext<FieldId extends string = string> {
  readonly available: boolean
  readonly fields: readonly RowDetailsField[]
  field(id: FieldId): RowDetailsField | undefined
}

/** Optional field groups and a summary over the same accepted display projection. */
export interface RowDetailsLayout<FieldId extends string = string> {
  readonly sections: readonly { readonly id: string; readonly title: string; readonly fieldIds: readonly FieldId[] }[]
  renderSummary?(context: RowDetailsContext<FieldId>): ReactNode
}

export type RowDetailsFormat = (column: ColumnDefinition, value: Scalar | undefined) => ReactNode

export function RowDetailsLayoutView({ definition, values, layout, formatValue, available }: {
  definition: TableDefinition; values: Readonly<Record<string, Scalar>>; layout?: RowDetailsLayout
  formatValue?: RowDetailsFormat; available: boolean
}) {
  const fields = definition.columns.map(column => {
    const value = Object.hasOwn(values, column.id) ? values[column.id] : undefined
    return { column, value, formatted: formatValue ? formatValue(column, value) : formatRemoteValue(value) }
  })
  const byId = new Map(fields.map(field => [field.column.id, field]))
  const unknown = layout?.sections.some(section => section.fieldIds.some(id => !byId.has(id))) ?? false
  useEffect(() => {
    if (unknown) console.warn('A row details layout references unavailable fields.')
  }, [layout, unknown])

  const groups = layout?.sections.flatMap(section => {
    const selected = Array.from(new Set(section.fieldIds)).flatMap(id => byId.get(id) ?? [])
    return selected.length ? [{ ...section, selected }] : []
  }) ?? []
  return <div className="space-y-4">
    {layout?.renderSummary?.({ available, fields, field: id => byId.get(id) })}
    {groups.length ? groups.map(group => <section key={group.id} className="space-y-2">
      <h3 className="font-medium">{group.title}</h3><FieldList fields={group.selected} />
    </section>) : <FieldList fields={fields} />}
  </div>
}

function FieldList({ fields }: { fields: readonly RowDetailsField[] }) {
  return <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
    {fields.map(({ column, formatted }) => <div key={column.id} className="contents">
      <dt className="min-w-0 break-words text-muted-foreground">{column.title}</dt>
      <dd className="min-w-0 whitespace-pre-wrap break-words">{formatted}</dd>
    </div>)}
  </dl>
}
