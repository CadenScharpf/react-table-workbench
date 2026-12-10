import type { Scalar, TableProblem, TableRow } from '../contracts/index.js'
import type { RemoteCommandResult } from './types.js'
import type { RowFieldDraft } from './rowPanelState.js'

declare const reviewedRow: unique symbol
/** A controller-issued snapshot that the user must compare before explicitly retrying a write. */
export interface RowReview {
  readonly row: TableRow
  readonly [reviewedRow]: true
}
export type RowEditSnapshot =
  | { readonly phase: 'eligible'; readonly current: TableRow; readonly draft: Readonly<Record<string, Scalar>> | undefined;
      readonly form?: RowEditDraftForm }
  | { readonly phase: 'ineligible' | 'retired'; readonly current?: undefined; readonly draft?: undefined; readonly form?: undefined }

export interface RowEditDraftForm {
  readonly fields: Readonly<Record<string, RowFieldDraft>>
  readonly removedFields: readonly string[]
  readonly requiresReview: boolean
  readonly problem?: TableProblem
}

/** Once confirmed, a failed read can be retried independently of the write. */
export type RowWriteResult = Exclude<RemoteCommandResult, { kind: 'accepted' }>
  | { readonly kind: 'accepted'; readonly value: undefined; readonly refreshFailed?: true }

/** A facade over one controller's record identity, drafts and conditional write lane. */
export interface RemoteRowEdit {
  subscribe(listener: () => void): () => void
  getSnapshot(): RowEditSnapshot
  change(values: Readonly<Record<string, Scalar>>): RemoteCommandResult
  changeField(columnId: string, field: RowFieldDraft): RemoteCommandResult
  discardField(columnId: string): RemoteCommandResult
  setProblem(problem: TableProblem | undefined): void
  discard(): RemoteCommandResult
  review(): Promise<RemoteCommandResult<RowReview>>
  save(options?: { readonly reviewed: RowReview }): Promise<RowWriteResult>
  remove(options?: { readonly reviewed: RowReview }): Promise<RowWriteResult>
}
