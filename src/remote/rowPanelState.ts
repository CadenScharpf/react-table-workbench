import type { Scalar, TableDefinition, TableRow } from '../contracts/index.js'
import type { RemoteRowEdit, RowReview, RowWriteResult } from './rowEditTypes.js'
import type { RemoteIdentity } from './types.js'

export type RowDetailsSnapshot =
  | { readonly phase: 'eligible' | 'refreshing'; readonly current: TableRow; readonly definition: TableDefinition;
      readonly canEdit: boolean; readonly canDelete: boolean; readonly draftAvailable: boolean }
  | { readonly phase: 'pending' | 'ineligible' | 'retired' }

/** Read authority for one displayed record, issued by the controller that accepted it. */
export interface RemoteRowDetails {
  subscribe(listener: () => void): () => void
  getSnapshot(): RowDetailsSnapshot
  beginEdit(): RemoteRowEdit | undefined
  confirmDelete(): (() => Promise<RowWriteResult>) | undefined
}

export interface RowPanelScope {
  readonly identity: RemoteIdentity
  readonly instance: symbol
  readonly generation: number
}

export type RowPanelTab = 'details' | 'notes'

export type RowPanelContent =
  | { readonly mode: 'details'; readonly row: RemoteRowDetails; readonly tab: RowPanelTab; readonly deleteAction?: () => Promise<RowWriteResult> }
  | { readonly mode: 'edit'; readonly row: RemoteRowDetails; readonly edit: RemoteRowEdit; readonly tab: 'details' }
  | { readonly mode: 'create' | 'selectedEdit' | 'selectedDelete'; readonly owner: symbol; readonly tab: 'details' }

/** A host supplies its own focus target and controls which scoped session is active. */
export type RowPanelSession<TFocus = unknown> = RowPanelContent & {
  readonly scope: RowPanelScope
  readonly focusReturn: TFocus
  readonly generation: number
}

export type RowFieldIntent = 'keep' | 'set' | 'clear'

export interface RowFieldDraft {
  readonly raw: string
  readonly parsed?: Scalar
  readonly intent: RowFieldIntent
  readonly touched: boolean
  readonly dirty: boolean
  readonly errors: readonly string[]
  readonly needsReconciliation?: boolean
}

/** Complete work is held by its original controller even when nothing renders it. */
export interface RowPanelDraft {
  readonly scope: RowPanelScope
  readonly target: { readonly kind: 'record'; readonly key: string; readonly rowReference: string; readonly precondition: string }
    | { readonly kind: 'create'; readonly owner: symbol }
    | { readonly kind: 'selectedEdit'; readonly owner: symbol }
  readonly version: number
  readonly fields: Readonly<Record<string, RowFieldDraft>>
  readonly review?: RowReview
}
