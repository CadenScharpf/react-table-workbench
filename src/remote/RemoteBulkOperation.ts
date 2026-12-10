import { hashKey } from '@tanstack/react-query'
import type { ComparableScalar, Scalar, TableProblem, TableQuery, TableRow } from '../contracts/index.js'
import type { RowEditSnapshot, RemoteRowEdit, RowWriteResult } from './rowEditTypes.js'
import type { RowFieldDraft } from './rowPanelState.js'
import type { SelectionAcknowledgement } from './selectionTypes.js'
import { RemoteTableError, type RemoteCommandResult, type RemoteIdentity } from './types.js'

export type BulkAction = 'update' | 'delete'
export type BulkChange = { readonly columnId: string; readonly intent: 'clear' }
  | { readonly columnId: string; readonly intent: 'set'; readonly value: ComparableScalar }
export type BulkTarget = { readonly rowRef: string; readonly label: string }
export type BulkField = { readonly columnId: string; readonly canClear: boolean } &
  ({ readonly state: 'common'; readonly value: Scalar } | { readonly state: 'mixed' })
type TargetSet = { readonly targetCount: number; readonly targets: readonly BulkTarget[] }
export type BulkPreparation = TargetSet & { readonly action: BulkAction; readonly expiresAt: string } &
  ({ readonly mode: 'single'; readonly record: TableRow; readonly selectedOneToken: string } |
   { readonly mode: 'multiple'; readonly fields: readonly BulkField[]; readonly maximumRows: number; readonly preparationToken: string })
export type BulkReview = TargetSet & { readonly operationId: string; readonly changes: readonly BulkChange[];
  readonly expiresAt: string; readonly recoverUntil: string; readonly executionToken: string; readonly recoveryToken: string }
export type BulkOutcome = { readonly operationId: string } &
  ({ readonly outcome: 'committed'; readonly affectedCount: number } | { readonly outcome: 'notCommitted' | 'pending' })

export interface BulkInput {
  readonly identity: RemoteIdentity
  readonly available: boolean
  readonly definitionVersion: number
  readonly query: TableQuery
  readonly selection?: SelectionAcknowledgement
  readonly permissions: { readonly update: boolean; readonly delete: boolean }
  readonly limits: { readonly update?: number; readonly delete?: number }
}
export interface BulkCapture {
  readonly action: BulkAction
  readonly identity: RemoteIdentity
  readonly definitionVersion: number
  readonly query: TableQuery
  readonly selection: SelectionAcknowledgement
  readonly count: number
}
export interface BulkTransport {
  prepare(capture: BulkCapture, signal: AbortSignal): Promise<BulkPreparation>
  single(capture: BulkCapture, token: string, values: Readonly<Record<string, Scalar>> | undefined, signal: AbortSignal): Promise<void>
  review(identity: RemoteIdentity, token: string, changes: readonly BulkChange[], signal: AbortSignal): Promise<BulkReview>
  execute(identity: RemoteIdentity, token: string, signal: AbortSignal): Promise<BulkOutcome>
  status(identity: RemoteIdentity, token: string, intent: 'reconcile' | 'cancel', signal: AbortSignal): Promise<BulkOutcome>
}
type Committed = { readonly capture: BulkCapture; readonly count: number; readonly refreshFailed: boolean }
export interface BulkSnapshot {
  readonly phase: 'idle' | 'preparing' | 'editing' | 'reviewing' | 'reviewed' | 'submitting' | 'uncertain' | 'checking' | 'changed' | 'committed'
  readonly action?: BulkAction
  readonly preparation?: BulkPreparation
  readonly review?: BulkReview
  readonly fields: Readonly<Record<string, RowFieldDraft>>
  readonly problem?: TableProblem
  readonly message?: string
  readonly committed?: Committed
}

const empty: BulkSnapshot = Object.freeze({ phase: 'idle', fields: Object.freeze({}) })
const retired: RowEditSnapshot = Object.freeze({ phase: 'retired' })
const accepted = (): RemoteCommandResult => ({ kind: 'accepted', value: undefined })
const unavailable = (): RemoteCommandResult<never> => ({ kind: 'superseded' })
const queryScope = (query: TableQuery) => [query.revision, query.context, query.globalSearch.trim(), query.columnFilters, query.advancedFilter]
const identityKey = (identity: RemoteIdentity) => hashKey([identity])
const ownerKey = (identity: RemoteIdentity) => hashKey([identity.principal, identity.table])
const scope = (input: BulkInput) => hashKey([input.identity, input.definitionVersion, queryScope(input.query), input.selection])
const pending = (state: BulkSnapshot) => ['submitting', 'uncertain', 'checking'].includes(state.phase)
const eligibleCount = (input: BulkInput) => {
  const count = Number(input.selection?.count ?? 0)
  return Number.isSafeInteger(count) && count > 0 ? count : 0
}

export function bulkCommandAvailability(input: BulkInput, action: BulkAction) {
  const count = eligibleCount(input)
  const maximum = input.limits[action]
  return { enabled: input.available && input.permissions[action] && (count === 1 ||
    count > 1 && Number.isInteger(maximum) && count <= maximum!),
    exceedsMaximum: count > 1 && Number.isInteger(maximum) && count > maximum!, maximum }
}

/** Transient state for one table owner. Only a reviewed token can enter the multi-record write lane. */
export class RemoteBulkOperation {
  private input: BulkInput | undefined
  private capture: BulkCapture | undefined
  private request: AbortController | undefined
  private recovery: { readonly operationId: string; readonly recoveryToken: string } | undefined
  private snapshot = empty
  private singleSnapshot = retired
  private singleOwner: TableRow['renderId'] | undefined
  private readonly listeners = new Set<() => void>()

  constructor(private readonly transport: BulkTransport, private readonly events: {
    committed(capture: BulkCapture): Promise<boolean>
    denied?(identity: RemoteIdentity, problem: Extract<TableProblem, { code: 'accessDenied' }>): void
  }) {}

  getSnapshot = () => this.snapshot
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  hasDrafts = () => Object.values(this.snapshot.fields).some(field => field.dirty) || pending(this.snapshot)

  private publish(snapshot: BulkSnapshot) {
    this.snapshot = Object.freeze(snapshot)
    const record = snapshot.preparation?.mode === 'single' && snapshot.preparation.action === 'update' ? snapshot.preparation.record : undefined
    this.singleSnapshot = record ? {
      phase: 'eligible', current: record, draft: Object.fromEntries(Object.entries(snapshot.fields)
        .filter(([, field]) => field.parsed !== undefined).map(([columnId, field]) => [columnId, field.parsed!])),
      form: { fields: snapshot.fields, problem: snapshot.problem, requiresReview: false, removedFields: [] },
    } : retired
    for (const listener of this.listeners) listener()
  }

  update(input: BulkInput) {
    const previous = this.input
    this.input = input
    const action = this.snapshot.action
    if (previous && ownerKey(input.identity) !== ownerKey(previous.identity)) { this.retire(); return }
    if (!action || this.snapshot.phase === 'committed') return
    if (!input.permissions[action] && !pending(this.snapshot)) { this.retire(); return }
    if (previous && identityKey(previous.identity) !== identityKey(input.identity)) {
      if (!pending(this.snapshot)) this.retire()
      else this.publish({ ...this.snapshot, preparation: undefined, review: undefined, fields: {} })
      return
    }
    if (previous && (scope(input) !== scope(previous) || previous.available && !input.available) && !pending(this.snapshot)) {
      this.invalidate('The selection or table scope changed. Prepare the current selection to continue.')
    }
  }

  retire = () => {
    this.request?.abort()
    this.request = undefined
    this.capture = undefined
    this.singleOwner = undefined
    this.recovery = undefined
    if (this.snapshot !== empty) this.publish(empty)
  }

  private invalidate(message: string, problem?: TableProblem) {
    this.request?.abort()
    this.request = undefined
    this.recovery = undefined
    this.publish({ phase: 'changed', action: this.snapshot.action, fields: this.snapshot.fields, message, problem })
  }

  private start(phase: BulkSnapshot['phase']) {
    this.request?.abort()
    const request = new AbortController()
    this.request = request
    this.publish({ ...this.snapshot, phase, problem: undefined, message: undefined })
    return request
  }

  private current(request: AbortController) { return this.request === request && !request.signal.aborted }

  async prepare(action: BulkAction, recapture = false) {
    const input = this.input
    if (!input?.selection || pending(this.snapshot) || !bulkCommandAvailability(input, action).enabled) return
    if (action === this.snapshot.action && !recapture && ['preparing', 'editing', 'reviewing', 'reviewed', 'changed'].includes(this.snapshot.phase)) return
    if (action !== this.snapshot.action) { this.retire(); this.publish({ ...empty, action }) }
    const previous = this.snapshot
    const capture: BulkCapture = { action, identity: input.identity, query: input.query, selection: input.selection,
      definitionVersion: input.definitionVersion, count: eligibleCount(input) }
    const request = this.start('preparing')
    this.capture = capture
    try {
      const preparation = await this.transport.prepare(capture, request.signal)
      if (!this.current(request)) return
      if (preparation.action !== action || preparation.targetCount !== capture.count || preparation.targets.length !== capture.count ||
        (preparation.mode === 'single') !== (capture.count === 1)) throw new Error('The server returned a different selection.')
      const fields = preparation.mode === 'multiple' ? Object.fromEntries(Object.entries(previous.fields).filter(([id, field]) =>
        preparation.fields.some(summary => summary.columnId === id && (field.intent !== 'clear' || summary.canClear)))) :
        this.singleOwner === preparation.record.renderId ? previous.fields : {}
      this.singleOwner = preparation.mode === 'single' ? preparation.record.renderId : undefined
      this.publish({ phase: 'editing', action, preparation, fields })
    } catch (error) { if (this.current(request)) this.failed(error) }
  }

  change = (columnId: string, field: RowFieldDraft) => {
    const state = this.snapshot
    if (!state.preparation || !['editing', 'reviewing', 'reviewed'].includes(state.phase)) return unavailable()
    this.request?.abort()
    const fields = { ...state.fields }
    if (field.intent === 'keep') delete fields[columnId]
    else fields[columnId] = field
    this.publish({ ...state, phase: 'editing', fields, review: undefined, problem: undefined, message: undefined })
    return accepted()
  }

  discard() {
    if (pending(this.snapshot)) return
    this.retire()
  }

  private changes(): BulkChange[] | undefined {
    const entries = Object.entries(this.snapshot.fields)
    if (this.snapshot.action === 'delete') return []
    const changes: BulkChange[] = []
    for (const [columnId, field] of entries) {
      if (field.errors.length || field.needsReconciliation) return
      if (field.intent === 'clear') changes.push({ columnId, intent: 'clear' })
      else if (field.parsed && field.parsed.kind !== 'null' && field.parsed.kind !== 'binary' && field.parsed.kind !== 'unsupported')
        changes.push({ columnId, intent: 'set', value: field.parsed })
      else return
    }
    return changes.length ? changes : undefined
  }

  async review() {
    const { phase, preparation } = this.snapshot
    const capture = this.capture
    const changes = this.changes()
    if (phase !== 'editing' || preparation?.mode !== 'multiple' || !capture || !changes) return
    const request = this.start('reviewing')
    try {
      const review = await this.transport.review(capture.identity, preparation.preparationToken, changes, request.signal)
      if (!this.current(request)) return
      if (review.targetCount !== capture.count || review.targets.length !== capture.count) throw new Error('The server returned a different review.')
      this.publish({ ...this.snapshot, phase: 'reviewed', review })
    } catch (error) { if (this.current(request)) this.failed(error) }
  }

  async apply() {
    const { phase, review } = this.snapshot
    const capture = this.capture
    if (phase !== 'reviewed' || !capture || !review) return
    this.recovery = { operationId: review.operationId, recoveryToken: review.recoveryToken }
    const request = this.start('submitting')
    try {
      const outcome = await this.transport.execute(capture.identity, review.executionToken, request.signal)
      if (this.current(request)) await this.acceptOutcome(capture, review.operationId, outcome, request)
    } catch (error) {
      if (!this.current(request)) return
      const problem = error instanceof RemoteTableError ? error.problem : undefined
      if (problem && [400, 403, 409, 410, 412, 413, 422, 428].includes(problem.status)) this.failed(error)
      else this.publish({ ...this.snapshot, phase: 'uncertain', message: 'The operation outcome is pending confirmation.' })
    }
  }

  async reconcile(intent: 'reconcile' | 'cancel' = 'reconcile') {
    const capture = this.capture
    const { review, phase } = this.snapshot
    const recovery = this.recovery ?? review
    if (!capture || !recovery || !['uncertain', 'reviewed'].includes(phase)) return
    this.recovery = { operationId: recovery.operationId, recoveryToken: recovery.recoveryToken }
    const request = this.start('checking')
    try {
      const outcome = await this.transport.status(capture.identity, recovery.recoveryToken, intent, request.signal)
      if (this.current(request)) await this.acceptOutcome(capture, recovery.operationId, outcome, request)
    } catch (error) {
      if (!this.current(request)) return
      if (this.deny(error)) return
      this.publish({ ...this.snapshot, phase: 'uncertain', message: error instanceof RemoteTableError ? error.problem.message :
        'The outcome could not be confirmed. Check again when the table is available.' })
    }
  }

  private async acceptOutcome(capture: BulkCapture, operationId: string, outcome: BulkOutcome, request: AbortController) {
    if (outcome.operationId !== operationId) throw new Error('The server returned a different operation.')
    if (outcome.outcome === 'pending') {
      this.publish({ ...this.snapshot, phase: 'uncertain', message: 'The operation is still pending. Check its outcome again.' }); return
    }
    if (outcome.outcome === 'notCommitted') { this.invalidate('The operation did not commit. Prepare and review again to retry.'); return }
    if (!('affectedCount' in outcome) || outcome.affectedCount !== capture.count) throw new Error('The server returned a different affected count.')
    await this.confirmed(capture, outcome.affectedCount, request)
  }

  private async confirmed(capture: BulkCapture, count: number, request: AbortController) {
    let refreshFailed: boolean
    try { refreshFailed = await this.events.committed(capture) }
    catch { refreshFailed = true }
    if (this.current(request)) {
      this.recovery = undefined
      this.publish({ ...empty, phase: 'committed', committed: { capture, count, refreshFailed } })
    }
    return refreshFailed
  }

  refreshSucceeded(committed: Committed) {
    if (this.snapshot.committed === committed) this.publish({ ...this.snapshot, committed: { ...committed, refreshFailed: false } })
  }

  private deny(error: unknown) {
    if (!(error instanceof RemoteTableError) || error.problem.code !== 'accessDenied') return false
    const identity = this.capture?.identity
    this.retire()
    if (identity) this.events.denied?.(identity, error.problem)
    return true
  }

  private failed(error: unknown) {
    if (this.deny(error)) return
    this.recovery = undefined
    const problem = error instanceof RemoteTableError ? error.problem : undefined
    const message = problem?.message ?? 'The selected row operation could not be completed.'
    if (!this.snapshot.preparation || problem && [403, 409, 410, 412, 428].includes(problem.status)) this.invalidate(message, problem)
    else this.publish({ ...this.snapshot, phase: 'editing', review: undefined, problem, message })
  }

  async commitSingle(remove = false): Promise<RowWriteResult> {
    const { phase, preparation } = this.snapshot
    const capture = this.capture
    if (phase !== 'editing' || preparation?.mode !== 'single' || !capture || capture.action !== (remove ? 'delete' : 'update')) return unavailable()
    const values = remove ? undefined : this.singleSnapshot.draft
    if (!remove && (!values || !Object.keys(values).length)) return unavailable()
    const request = this.start('submitting')
    try {
      await this.transport.single(capture, preparation.selectedOneToken, values, request.signal)
      if (!this.current(request)) return unavailable()
      const refreshFailed = await this.confirmed(capture, 1, request)
      return { kind: 'accepted', value: undefined, ...(refreshFailed ? { refreshFailed: true } : {}) }
    } catch (error) {
      if (!this.current(request)) return unavailable()
      const problem = error instanceof RemoteTableError ? error.problem : undefined
      if (problem) this.failed(error)
      else this.invalidate('The write outcome could not be confirmed. Refresh the table before preparing again.')
      return { kind: 'rejected', problem }
    }
  }

  /** Separate ordinary form for a server-authorized off-page selection. */
  readonly singleEdit: RemoteRowEdit = {
    subscribe: this.subscribe, getSnapshot: () => this.singleSnapshot,
    change: values => {
      for (const [columnId, parsed] of Object.entries(values)) {
        const result = this.change(columnId, { raw: parsed.kind === 'null' ? '' : String(parsed.value), parsed,
          intent: parsed.kind === 'null' ? 'clear' : 'set', touched: true, dirty: true, errors: [] })
        if (result.kind !== 'accepted') return result
      }
      return accepted()
    },
    changeField: this.change,
    discardField: columnId => this.change(columnId, { raw: '', intent: 'keep', touched: false, dirty: false, errors: [] }),
    discard: () => { this.publish({ ...this.snapshot, fields: {}, problem: undefined }); return accepted() },
    setProblem: () => {},
    review: async () => unavailable(),
    save: () => this.commitSingle(), remove: () => this.commitSingle(true),
  }
}
