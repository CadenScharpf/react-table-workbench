/** Exact nonnegative base-10 counts. Use decodeCount at untrusted boundaries. */
export type Count = string
/** An opaque host-owned revision, independent of working/document concurrency. */
export type Revision = string

export type NullScalar = { readonly kind: 'null'; readonly value?: never }
export type Scalar =
  | NullScalar
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'boolean'; readonly value: boolean }
  | { readonly kind: 'integer'; readonly value: number }
  | { readonly kind: 'bigint'; readonly value: string }
  | { readonly kind: 'decimal'; readonly value: string }
  | { readonly kind: 'date'; readonly value: string }
  | { readonly kind: 'time'; readonly value: string }
  | { readonly kind: 'localDateTime'; readonly value: string }
  | { readonly kind: 'offsetDateTime'; readonly value: string }
  | { readonly kind: 'binary'; readonly value: string }
  | { readonly kind: 'unsupported'; readonly value: string; readonly reason: 'unsupportedType' | 'nonFinite' | 'outOfRange' }
export type NonNullScalar = Exclude<Scalar, NullScalar>
export type ComparableScalar = Exclude<NonNullScalar, { readonly kind: 'binary' | 'unsupported' }>
export type ColumnKind = NonNullScalar['kind']
export type SingleValueOperator = 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte' | 'contains' | 'startsWith' | 'endsWith'
export type FilterOperator = SingleValueOperator | 'between' | 'in' | 'notIn' | 'isNull' | 'isNotNull'
export type AggregateFunction = 'count' | 'sum' | 'average' | 'min' | 'max'

export interface ColumnDefinition {
  readonly id: string
  readonly title: string
  /** Optional host-declared logical field for presentation; durable state always uses id. */
  readonly field?: string
  readonly kind: ColumnKind
  readonly nullable: boolean
  readonly filterOperators: readonly FilterOperator[]
  readonly aggregateFunctions: readonly AggregateFunction[]
  readonly sortable: boolean
  readonly groupable: boolean
  readonly searchable: boolean
  readonly editable: boolean
  readonly filterValuesSupported: boolean
  readonly comparisonProfileId: string | null
  readonly maxLength?: number
  readonly precision?: number
  readonly scale?: number
  readonly minimum?: number | string
  readonly maximum?: number | string
}

type PredicateIdentity = { readonly kind: 'predicate'; readonly columnId: string; readonly children?: never }
export type Predicate = PredicateIdentity & (
  | { readonly operator: SingleValueOperator; readonly value: ComparableScalar; readonly lower?: never; readonly upper?: never; readonly values?: never }
  | { readonly operator: 'between'; readonly lower: ComparableScalar; readonly upper: ComparableScalar; readonly value?: never; readonly values?: never }
  | { readonly operator: 'in' | 'notIn'; readonly values: readonly (ComparableScalar | NullScalar)[]; readonly value?: never; readonly lower?: never; readonly upper?: never }
  | { readonly operator: 'isNull' | 'isNotNull'; readonly value?: never; readonly values?: never; readonly lower?: never; readonly upper?: never }
)
export type Filter = Predicate | { readonly kind: 'and' | 'or'; readonly children: readonly Filter[]; readonly columnId?: never; readonly operator?: never }
export interface Sort { readonly columnId: string; readonly direction: 'asc' | 'desc' }
export interface Aggregate { readonly columnId: string; readonly function: AggregateFunction }
export interface GroupPathElement { readonly columnId: string; readonly value: Scalar }
export interface TableLimits {
  readonly pageSize: number
  readonly searchLength: number
  readonly filterDepth: number
  readonly filterNodes: number
}
export interface ViewCriteria {
  readonly sorts: readonly Sort[]
  readonly groupBy: readonly string[]
  readonly aggregates: readonly Aggregate[]
  readonly globalSearch: string
  readonly columnFilters: readonly Predicate[]
  readonly advancedFilter: Filter | null
}
export interface TableQuery extends ViewCriteria {
  readonly revision: Revision
  readonly context: Readonly<Record<string, Scalar>>
  readonly offset: number
  readonly limit: number
  readonly groupPath: readonly GroupPathElement[]
  readonly selectionHandle?: string
}
export interface ViewColumn {
  readonly id: string
  readonly visible: boolean
  readonly width: number | null
  readonly alias: string | null
  readonly pin: 'left' | 'right' | null
}
/** Only durable presentation/query preferences; no row, context or workflow state. */
export interface WorkingView extends ViewCriteria {
  readonly version: 1
  readonly columns: readonly ViewColumn[]
  readonly pageSize: number
}
export interface ExportColumn { readonly id: string; readonly title: string | null; readonly width: number | null }
/** Reusable export configuration, independent of recipients and execution evidence. */
export interface ExportTemplate extends ViewCriteria {
  readonly version: 1
  readonly columns: readonly ExportColumn[]
  readonly rowScope: 'all' | 'visible' | 'selected'
  readonly format: 'csv' | 'xlsx' | 'pdf' | 'clipboard'
  readonly layout: { readonly orientation: 'portrait' | 'landscape' }
}
export interface TableDefinition {
  readonly id: string
  readonly title: string
  readonly columns: readonly ColumnDefinition[]
  readonly identityVersion: string | null
  readonly configuredLoadingMode: 'server' | 'client'
  readonly effectiveLoadingMode: 'server' | 'client'
  readonly comparisonProfiles: readonly string[]
  readonly permissions: { readonly read: boolean; readonly create: boolean; readonly update: boolean; readonly delete: boolean }
  readonly capabilities: {
    readonly selection: boolean; readonly filtering: boolean; readonly sorting: boolean; readonly grouping: boolean; readonly export: boolean
    readonly columnPinning: boolean; readonly columnReordering: boolean; readonly columnRenaming: boolean
    readonly columnVisibility: boolean; readonly columnSizing: boolean
  }
  readonly operationSupport: { readonly selectionSupported: boolean; readonly exportSupported: boolean }
  readonly limits: TableLimits
}
export interface Notice { readonly code: string; readonly message: string }
export interface ResolvedWorkingState {
  readonly view: WorkingView
  readonly sourceSavedViewId: string | null
  readonly revision: Revision | null
  readonly origin: 'working' | 'shared' | 'base'
  readonly unknownVersionRetained: boolean
}
export interface TableBootstrap {
  readonly definition: TableDefinition
  readonly baseline: WorkingView
  readonly working: ResolvedWorkingState
  readonly revision: Revision
  readonly notices: readonly Notice[]
}
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue }
export interface TableRow {
  readonly renderId: string
  readonly rowReference: string | null
  readonly values: Readonly<Record<string, Scalar>>
  readonly mutationPrecondition: string | null
  readonly permittedActions: { readonly update: boolean; readonly delete: boolean }
  readonly annotations: Readonly<Record<string, JsonValue>>
  readonly selected?: boolean
}
export interface AggregateValue extends Aggregate { readonly value: Scalar }
export interface TableGroup {
  readonly key: string
  readonly path: readonly GroupPathElement[]
  readonly matchingCount: Count
  readonly aggregates: readonly AggregateValue[]
  readonly hasChildren: boolean
}
export interface PageReceipt { readonly token: string; readonly boundaryId: string; readonly expiresAt: string }
interface QueryResultBase {
  readonly revision: Revision
  readonly queryFingerprint: string
  readonly authorizedTotalCount: Count
  readonly filteredRowCount: Count
  readonly offset: number
  readonly limit: number
}
export type QueryResult = QueryResultBase & (
  | { readonly kind: 'rows'; readonly rows: readonly TableRow[]; readonly pageReceipt?: PageReceipt; readonly groups?: never; readonly siblingGroupCount?: never }
  | { readonly kind: 'groups'; readonly groups: readonly TableGroup[]; readonly siblingGroupCount: Count; readonly rows?: never; readonly pageReceipt?: never }
)
interface ProblemDetails {
  readonly message: string
  readonly fieldErrors?: Readonly<Record<string, readonly string[]>>
  readonly notices?: readonly Notice[]
}
export type TableProblem = ProblemDetails & (
  | { readonly code: 'accessDenied'; readonly status: 403; readonly recovery: 'reauthenticate' }
  | { readonly code: 'staleSnapshot' | 'staleEvidence'; readonly status: 409; readonly recovery: 'refresh' }
  | { readonly code: 'expiredEvidence'; readonly status: 410; readonly recovery: 'refresh' }
  | { readonly code: 'preconditionFailed'; readonly status: 412; readonly recovery: 'reload' }
  | { readonly code: 'validationFailed' | 'unsupportedOperation'; readonly status: 422; readonly recovery: 'correctInput' }
  | { readonly code: 'preconditionRequired'; readonly status: 428; readonly recovery: 'reload' }
)
