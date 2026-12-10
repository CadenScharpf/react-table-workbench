import type { Count, PageReceipt, TableQuery } from '../contracts/index.js'
import type { RemoteIdentity, RemoteSnapshot } from './types.js'

/** Selection revisions/fingerprints are authoritative source acknowledgements, never browser hashes. */
export interface SelectionAcknowledgement {
  readonly handle: string
  readonly revision: string
  readonly snapshotRevision: string
  readonly queryFingerprint: string
  readonly count: Count
  readonly mode: 'explicit' | 'allFiltered'
  readonly status: 'ready' | 'capturing'
}
export interface SelectionInput<Q = TableQuery> {
  readonly identity: RemoteIdentity
  readonly snapshotRevision: string
  readonly query: Q
  readonly enabled: boolean
  /** Mask dependent content during parent confirmation without discarding the captured base. */
  readonly active?: boolean
  readonly rowReferences?: readonly string[]
}
export interface SelectionPage<Q = TableQuery> {
  readonly query: Q
  readonly evidence: PageReceipt | null
  readonly rows: readonly { readonly renderId: string; readonly rowReference: string | null }[]
  readonly assertCurrent: () => void
}
export interface SelectionChange<Q = TableQuery> {
  readonly kind: 'row' | 'page' | 'range' | 'prune'
  readonly query: Q
  readonly pageQuery?: Q
  readonly evidence?: PageReceipt
  readonly rowReference?: string
  readonly selected?: boolean
  readonly rowReferences?: readonly string[]
  readonly range?: { readonly start: number; readonly count: number }
}
export interface SelectionIntent<Q = TableQuery> {
  readonly basis: SelectionAcknowledgement | null
  readonly query: Q
  readonly allFiltered: boolean
  readonly changes: readonly { readonly rowReference: string; readonly selected: boolean }[]
  readonly rowReferences: readonly string[]
  readonly pageChanges?: readonly { readonly page: SelectionPage<Q>; readonly range?: SelectionChange<Q>['range'] }[]
}
export interface SelectionCommit extends SelectionAcknowledgement { readonly selectedRowReferences: readonly string[] }
export interface SelectionTransport<Q = TableQuery> {
  create(identity: RemoteIdentity, request: { readonly mode: 'explicit' | 'allFiltered'; readonly query: Q; readonly snapshotRevision: string }, signal: AbortSignal): Promise<SelectionAcknowledgement>
  change(identity: RemoteIdentity, current: SelectionAcknowledgement, change: SelectionChange<Q>, signal: AbortSignal): Promise<SelectionAcknowledgement>
  clear(identity: RemoteIdentity, current: SelectionAcknowledgement, signal: AbortSignal): Promise<void>
  read(identity: RemoteIdentity, current: SelectionAcknowledgement, signal: AbortSignal): Promise<SelectionAcknowledgement>
  membership(identity: RemoteIdentity, current: SelectionAcknowledgement, rowReferences: readonly string[], signal: AbortSignal): Promise<readonly string[]>
  /** The source verifies identity/order; protected references may be freshly randomized on each read. */
  acquirePage?(identity: RemoteIdentity, page: SelectionPage<Q>, signal: AbortSignal): Promise<PageReceipt | null>
  /** Optional immutable-fork transaction; a superseded fork never mutates the acknowledged base. */
  commit?(identity: RemoteIdentity, intent: SelectionIntent<Q>, signal: AbortSignal): Promise<SelectionCommit>
}
export interface SelectionSnapshot<Q = TableQuery> extends SelectionInput<Q> {
  readonly phase: 'none' | 'suspended' | 'capturing' | 'pruning' | 'clearing' | 'ready' | 'error' | 'denied'
  readonly record: SelectionAcknowledgement | undefined
  readonly acknowledged: SelectionAcknowledgement | undefined
  readonly count: Count
  readonly requestedRows: Readonly<Record<string, boolean>>
  readonly requestedAllFiltered: boolean
  readonly committedMembership: { readonly revision: string; readonly rowReferences: readonly string[]; readonly selectedRowReferences: readonly string[] } | undefined
  readonly error: RemoteSnapshot['error']
}
