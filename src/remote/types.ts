import type { QueryClient, QueryKey } from '@tanstack/react-query'
import type { QueryResult, Scalar, TableBootstrap, TableDefinition, TableProblem, TableQuery, TableRow, WorkingView } from '../contracts/index.js'

export interface RemoteIdentity {
  readonly principal: string
  readonly table: string
  readonly context: Readonly<Record<string, Scalar>>
}
export interface RemotePatch {
  readonly revision: string
  readonly rowReference: string
  readonly precondition: string
  readonly values: Readonly<Record<string, Scalar>>
}
export interface RemoteTransport {
  bootstrap(identity: RemoteIdentity, signal: AbortSignal): Promise<TableBootstrap | RemoteBootstrap>
  query(identity: RemoteIdentity, query: TableQuery, signal: AbortSignal): Promise<QueryResult>
  patch?(identity: RemoteIdentity, patch: RemotePatch, signal: AbortSignal, definition: TableDefinition): Promise<void>
  remove?(identity: RemoteIdentity, row: Omit<RemotePatch, 'values'>, signal: AbortSignal): Promise<void>
  filterValues?(identity: RemoteIdentity, request: FilterValuesRequest, signal: AbortSignal, metadata: RemoteBootstrap): Promise<FilterValuesPage>
}
export interface FilterValuesRequest { readonly columnId: string; readonly query: TableQuery; readonly search: string; readonly offset: number; readonly limit: number }
export interface FilterValuesPage { readonly values: readonly Scalar[]; readonly hasMore: boolean }
export interface FilterValuesState {
  readonly values: readonly Scalar[]; readonly hasMore: boolean; readonly isPending: boolean; readonly isFetching: boolean
  readonly isError: boolean; readonly error: string | undefined
}
/** Query owns data and pagination; consumers observe an immutable, scope-checked projection. */
export interface FilterValuesModel {
  subscribe(listener: () => void): () => void
  getSnapshot(): FilterValuesState
  loadMore(): void
  retry(): void
  dispose(): void
}
/** Optional host-owned presentation/operation metadata captured with the portable bootstrap. Never persisted as a view. */
export interface RemoteBootstrap {
  readonly bootstrap: TableBootstrap
  readonly binding: unknown
}
export interface RemoteQueryKeys {
  scope(identity: RemoteIdentity): QueryKey
  bootstrap(identity: RemoteIdentity): QueryKey
  query(identity: RemoteIdentity, query: TableQuery): QueryKey
}
export interface RemoteTableOptions {
  readonly client: QueryClient
  readonly identity: RemoteIdentity
  readonly transport: RemoteTransport
  readonly keys?: RemoteQueryKeys
  readonly rowsEnabled?: boolean
  readonly workingState?: RemoteWorkingTransport
  /** Required for drafts: host-guaranteed identity across compatible reads. renderId alone is request-local in the portable contract. */
  readonly getRecordKey?: (row: TableRow) => string
  /** Host-owned editor constraints that are not part of the portable definition. */
  readonly getFieldPolicy?: (columnId: string, binding: unknown) => unknown
}
export interface RemoteSnapshot {
  readonly identity: RemoteIdentity
  readonly phase: 'idle' | 'bootstrapping' | 'loading' | 'ready' | 'denied' | 'error'
  readonly bootstrap: TableBootstrap | undefined
  readonly binding: unknown
  readonly view: WorkingView | undefined
  readonly query: TableQuery | undefined
  readonly result: QueryResult | undefined
  readonly groups: Readonly<Record<string, RemoteGroupPage>>
  readonly working: RemoteWorkingState | undefined
  readonly pageIndex: number
  readonly rowsEnabled: boolean
  /** Only drafts for currently eligible rows are observable. Other compatible drafts remain private. */
  readonly drafts: Readonly<Record<string, Readonly<Record<string, Scalar>>>>
  readonly error: { readonly message: string; readonly problem?: TableProblem } | undefined
}
export type WorkingScope = Pick<RemoteIdentity, 'principal' | 'table'>
export interface WorkingDraft { readonly view: WorkingView; readonly sourceSavedViewId: string | null }
export interface WorkingReset extends WorkingDraft { readonly revision: string; readonly metadata?: RemoteBootstrap }
/** Optional persistence. Context, rows, selection and snapshot revisions never become working documents. */
export interface RemoteWorkingTransport {
  save(scope: WorkingScope, draft: WorkingDraft, revision: string | null, signal: AbortSignal, metadata: RemoteBootstrap): Promise<{ readonly revision: string }>
  resolveSavedView?(scope: WorkingScope, id: string, signal: AbortSignal, metadata: RemoteBootstrap): Promise<WorkingDraft>
  resetDefaults?(scope: WorkingScope, revision: string | null, signal: AbortSignal, metadata: RemoteBootstrap): Promise<WorkingReset>
}
export interface RemoteWorkingState {
  readonly status: 'saved' | 'pending' | 'saving' | 'conflict' | 'error' | 'retained' | 'unavailable'
  readonly revision: string | null
  readonly sourceSavedViewId: string | null
  readonly error: RemoteSnapshot['error']
  readonly review: { readonly revision: string | null; readonly view: WorkingView; readonly sourceSavedViewId: string | null } | undefined
}
/** Transient paging for an accepted expanded group; never part of a saved view. */
export interface RemoteGroupPage {
  readonly expanded: boolean
  readonly pageIndex: number
  readonly phase: 'loading' | 'ready' | 'error'
  readonly query: TableQuery
  readonly result: QueryResult | undefined
  readonly error: RemoteSnapshot['error']
}
export type RemoteCommandResult<T = void> = { readonly kind: 'accepted'; readonly value: T }
  | { readonly kind: 'rejected'; readonly problem?: TableProblem }
  | { readonly kind: 'superseded' }

/** Safe transport failure; the binding supplies the codec-validated problem. */
export class RemoteTableError extends Error {
  constructor(readonly problem: TableProblem) { super(problem.message) }
}
/** A write is confirmed even when its follow-up metadata/application step fails. */
export class RemoteWorkingAcknowledgementError extends RemoteTableError {
  constructor(readonly revision: string) {
    super({ status: 409, code: 'staleSnapshot', message: 'The working view was reset, but its metadata could not be refreshed. Review before continuing.', recovery: 'refresh' })
  }
}
