import { Debouncer } from '@tanstack/pacer/debouncer'
import { hashKey } from '@tanstack/react-query'
import type { TableBootstrap, TableProblem, WorkingView } from '../contracts/index.js'
import { ContractValidationError } from '../contracts/index.js'
import { RemoteTableError, RemoteWorkingAcknowledgementError, type RemoteBootstrap, type RemoteCommandResult, type RemoteWorkingState,
  type RemoteWorkingTransport, type WorkingDraft, type WorkingScope } from './types.js'
import { reconcileRemoteView } from './reconcileView.js'

const unsupported = (): RemoteCommandResult<never> => ({ kind: 'rejected', problem: { status: 422, code: 'unsupportedOperation',
  message: 'This working-view operation is unavailable.', recovery: 'correctInput' } })
type Outcome = RemoteCommandResult<unknown>

/** One conditional document queue; the table controller remains the sole view owner. */
export class WorkingStateCoordinator {
  private state: RemoteWorkingState
  private pending: { readonly sequence: number; readonly draft: WorkingDraft } | undefined
  private sequence = 0
  private active = true
  private retained: boolean
  private stopped = false
  private paused = false
  private write: Promise<RemoteCommandResult> | undefined
  private reset: Promise<Outcome> | undefined
  private readonly cancellations = new Set<AbortController>()
  private resolution: AbortController | undefined
  private metadata: RemoteBootstrap | undefined
  private acknowledged: WorkingDraft
  private readonly debouncer = new Debouncer(() => { void this.flush() }, { wait: 350 })

  constructor(private readonly scope: WorkingScope, metadata: RemoteBootstrap, private readonly transport: RemoteWorkingTransport | undefined,
    private readonly owner: { publish(state: RemoteWorkingState): void; apply(view: WorkingView, metadata?: RemoteBootstrap): Promise<Outcome>;
      baseline(): WorkingView; denied(problem: TableProblem): void }) {
    this.metadata = metadata
    const initial = metadata.bootstrap.working
    this.acknowledged = { view: initial.view, sourceSavedViewId: initial.sourceSavedViewId }
    this.retained = initial.unknownVersionRetained
    this.state = { status: this.retained ? 'retained' : transport ? 'saved' : 'unavailable', revision: initial.revision,
      sourceSavedViewId: initial.sourceSavedViewId, error: undefined, review: undefined }
    this.publish({})
  }
  private publish(change: Partial<RemoteWorkingState>) {
    this.state = Object.freeze({ ...this.state, ...change })
    this.owner.publish(this.state)
  }
  private available(): boolean { return this.active && Boolean(this.transport) }
  private problem(error: unknown): TableProblem | undefined {
    return error instanceof RemoteTableError || error instanceof ContractValidationError ? error.problem : undefined
  }
  private fail(error: unknown): RemoteCommandResult<never> {
    if (!this.active) return { kind: 'superseded' }
    const problem = this.problem(error)
    if (problem?.status === 403) this.owner.denied(problem)
    else {
      this.stopped = true
      this.debouncer.cancel()
      this.publish({ ...(error instanceof RemoteWorkingAcknowledgementError ? { revision: error.revision } : {}),
        status: problem?.status === 412 || error instanceof RemoteWorkingAcknowledgementError ? 'conflict' : 'error', error: {
        message: problem?.message ?? 'The working view could not be saved. Your changes remain here.', ...(problem ? { problem } : {}) } })
    }
    return problem ? { kind: 'rejected', problem } : { kind: 'rejected' }
  }
  private revision(value: string) {
    if (typeof value !== 'string' || !value.trim()) throw new Error('The working revision is missing.')
    this.publish({ revision: value })
  }
  offer(view: WorkingView, sourceSavedViewId = this.state.sourceSavedViewId, resumeFailedSave = true) {
    if (!this.active) return
    const resume = resumeFailedSave && this.stopped && this.state.status === 'error' && !this.retained
    if (resume) this.stopped = false
    this.sequence++
    this.resolution?.abort()
    this.pending = { sequence: this.sequence, draft: Object.freeze({ view, sourceSavedViewId }) }
    this.publish({ sourceSavedViewId, ...(resume ? { error: undefined } : {}), status: this.retained ? 'retained' : !this.transport ? 'unavailable' :
      this.stopped ? this.state.status : this.write || this.paused ? 'saving' : 'pending' })
    if (this.available() && !this.retained && !this.stopped && !this.paused) this.debouncer.maybeExecute()
  }
  retainFuture() {
    if (this.retained) return
    this.retained = true; this.debouncer.cancel()
    this.publish({ status: 'retained' })
  }
  updateMetadata(metadata: RemoteBootstrap) {
    this.metadata = metadata
    const fresh = metadata.bootstrap.working
    if (fresh.unknownVersionRetained) this.retainFuture()
    else if (!this.write && !this.reset && this.acknowledged.sourceSavedViewId !== null &&
      this.state.sourceSavedViewId === this.acknowledged.sourceSavedViewId && fresh.sourceSavedViewId === null &&
      hashKey([fresh.view]) === hashKey([reconcileRemoteView(this.acknowledged.view, metadata.bootstrap)])) {
      // A proven association-only deletion may advance the document revision without replacing local settings.
      this.acknowledged = { view: fresh.view, sourceSavedViewId: null }
      if (this.pending) this.pending = { ...this.pending, draft: { ...this.pending.draft, sourceSavedViewId: null } }
      this.publish({ sourceSavedViewId: null, revision: fresh.revision })
    }
  }
  async flush(): Promise<RemoteCommandResult> {
    this.debouncer.cancel()
    if (!this.active) return { kind: 'superseded' }
    if (!this.available() || this.retained) return unsupported()
    if (this.stopped) return this.state.error?.problem ? { kind: 'rejected', problem: this.state.error.problem } : { kind: 'rejected' }
    while (this.active && !this.paused && (this.pending || this.write)) {
      if (!this.write) {
        const pending = this.pending!
        this.write = this.save(pending)
      }
      const current = this.write, outcome = await current
      if (this.write === current) this.write = undefined
      if (outcome.kind !== 'accepted') return outcome
    }
    return this.active ? { kind: 'accepted', value: undefined } : { kind: 'superseded' }
  }
  private async save(pending: NonNullable<WorkingStateCoordinator['pending']>): Promise<RemoteCommandResult> {
    const cancellation = new AbortController(); this.cancellations.add(cancellation)
    this.publish({ status: 'saving', error: undefined })
    try {
      const acknowledged = await this.transport!.save(this.scope, pending.draft, this.state.revision, cancellation.signal, this.metadata!)
      if (!this.active) return { kind: 'superseded' }
      this.revision(acknowledged.revision)
      this.acknowledged = pending.draft
      if (this.pending?.sequence === pending.sequence) this.pending = undefined
      this.publish({ status: this.pending ? 'pending' : 'saved', error: undefined, review: undefined })
      return { kind: 'accepted', value: undefined }
    } catch (error) { return this.fail(error) }
    finally { this.cancellations.delete(cancellation) }
  }
  review(working: TableBootstrap['working']) {
    if (!this.active) return
    this.publish({ review: Object.freeze({ revision: working.revision, view: working.view, sourceSavedViewId: working.sourceSavedViewId }) })
  }
  retry(): Promise<RemoteCommandResult> {
    if (!this.active) return Promise.resolve({ kind: 'superseded' })
    if (this.state.status === 'conflict' && !this.state.review) return Promise.resolve(this.state.error?.problem ? { kind: 'rejected', problem: this.state.error.problem } : unsupported())
    if (this.state.review) this.publish({ revision: this.state.review.revision, review: undefined })
    this.stopped = false
    return this.flush()
  }
  async resetSource(): Promise<Outcome> {
    if (!this.active) return { kind: 'superseded' }
    const id = this.state.sourceSavedViewId
    if (!id) {
      const applied = this.owner.apply(this.owner.baseline())
      this.offer(this.owner.baseline(), null)
      const sequence = this.sequence
      await applied
      return this.active && sequence === this.sequence ? { kind: 'accepted', value: undefined } : { kind: 'superseded' }
    }
    if (!this.transport?.resolveSavedView) return unsupported()
    const sequence = ++this.sequence, cancellation = new AbortController()
    this.resolution?.abort(); this.resolution = cancellation; this.cancellations.add(cancellation)
    try {
      const resolved = await this.transport.resolveSavedView(this.scope, id, cancellation.signal, this.metadata!)
      if (!this.active || sequence !== this.sequence) return { kind: 'superseded' }
      const applied = this.owner.apply(resolved.view)
      this.offer(resolved.view, resolved.sourceSavedViewId)
      const appliedSequence = this.sequence
      await applied
      return this.active && appliedSequence === this.sequence ? { kind: 'accepted', value: undefined } : { kind: 'superseded' }
    } catch (error) { return !this.active || sequence !== this.sequence ? { kind: 'superseded' } : this.fail(error) }
    finally { this.cancellations.delete(cancellation); if (this.resolution === cancellation) this.resolution = undefined }
  }
  resetDefaults(): Promise<Outcome> {
    if (this.reset) return this.reset
    const reset = this.performReset().finally(() => { if (this.reset === reset) this.reset = undefined })
    this.reset = reset
    return reset
  }
  private async performReset(): Promise<Outcome> {
    if (!this.available() || !this.transport?.resetDefaults) return unsupported()
    const sequence = ++this.sequence, cancellation = new AbortController()
    this.resolution?.abort(); this.cancellations.add(cancellation)
    this.paused = true; this.debouncer.cancel()
    try {
      if (this.write) { const current = this.write; await current; if (this.write === current) this.write = undefined }
      if (!this.active || sequence !== this.sequence) return { kind: 'superseded' }
      if (this.state.review) this.publish({ revision: this.state.review.revision, review: undefined })
      this.publish({ status: 'saving' })
      const acknowledged = await this.transport.resetDefaults(this.scope, this.state.revision, cancellation.signal, this.metadata!)
      if (!this.active) return { kind: 'superseded' }
      this.revision(acknowledged.revision)
      this.retained = false; this.stopped = false
      if (sequence !== this.sequence) return { kind: 'superseded' }
      const applied = this.owner.apply(acknowledged.view, acknowledged.metadata)
      this.pending = undefined
      this.acknowledged = { view: acknowledged.view, sourceSavedViewId: acknowledged.sourceSavedViewId }
      this.publish({ sourceSavedViewId: acknowledged.sourceSavedViewId, status: 'saved', error: undefined, review: undefined })
      await applied
      return this.active && sequence === this.sequence ? { kind: 'accepted', value: undefined } : { kind: 'superseded' }
    } catch (error) { return this.fail(error) }
    finally {
      this.cancellations.delete(cancellation); this.paused = false
      if (this.active && this.pending && !this.stopped && !this.retained) {
        this.publish({ status: 'pending' }); this.debouncer.maybeExecute()
      }
    }
  }
  disconnect() {
    this.active = false; this.debouncer.cancel(); this.pending = undefined; this.metadata = undefined
    for (const cancellation of this.cancellations) cancellation.abort()
    this.cancellations.clear()
  }
}
