import { hashKey, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { ContractValidationError, decodeCount, type TableQuery } from '../contracts/index.js'
import { RemoteTableError, type RemoteCommandResult, type RemoteIdentity, type RemoteSnapshot } from './types.js'
import { remoteTableKeys } from './queryKeys.js'
import type { SelectionAcknowledgement, SelectionChange, SelectionCommit, SelectionInput, SelectionIntent, SelectionPage, SelectionSnapshot, SelectionTransport } from './selectionTypes.js'

const unavailable = () => new RemoteTableError({ status: 422, code: 'unsupportedOperation', recovery: 'correctInput', message: 'Selection is unavailable for this table or page.' })
const changedPage = () => new RemoteTableError({ status: 409, code: 'staleEvidence', recovery: 'refresh', message: 'The page changed. Select the rows again.' })
class RequestFailure { constructor(readonly cause: unknown, readonly criteria: string) {} }
const defaultCriteria = (query: unknown) => {
  if (!query || typeof query !== 'object') return query
  const value = query as Record<string, unknown>
  return [value.globalSearch ?? '', value.columnFilters, value.advancedFilter ?? null, value.context]
}

/** One mutable write queue, with an explicit immutable-fork seam for atomic dependent reads. */
export class RemoteSelectionController<Q = TableQuery> {
  private input: SelectionInput<Q>
  private criteria: string
  private generation = 0
  private disposed = false
  private connected = true
  private inputHash: string
  private readonly listeners = new Set<() => void>()
  private readonly requests = new Set<AbortController>()
  private tail: Promise<unknown> = Promise.resolve()
  private pending = 0
  private record: SelectionAcknowledgement | undefined
  private recordCriteria: string | undefined
  private phase: SelectionSnapshot<Q>['phase'] = 'none'
  private error: RemoteSnapshot['error']
  private intent: SelectionIntent<Q> | undefined
  private fork: AbortController | undefined
  private forkSequence = 0
  private requestedRows: Readonly<Record<string, boolean>> = Object.freeze({})
  private requestedAllFiltered = false
  private committedMembership: SelectionSnapshot<Q>['committedMembership']
  private pageReferences: readonly string[] = []
  private snapshot: SelectionSnapshot<Q>
  readonly queryClient: QueryClient

  constructor(private readonly options: {
    readonly client: QueryClient; readonly input: SelectionInput<Q>; readonly transport: SelectionTransport<Q>
    readonly criteria?: (query: Q) => unknown; readonly queryPolicy?: 'prune' | 'clear'
    readonly membershipKey?: (identity: RemoteIdentity) => QueryKey
    readonly onAccessDenied?: (error: RemoteTableError) => void
  }) {
    this.input = options.input
    this.queryClient = options.client
    this.inputHash = hashKey([this.input])
    this.criteria = this.signature(this.input)
    this.snapshot = this.makeSnapshot()
  }
  getSnapshot = () => this.snapshot
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private signature(input: SelectionInput<Q>) {
    return hashKey([input.identity, input.snapshotRevision, (this.options.criteria ?? defaultCriteria)(input.query)])
  }
  private makeSnapshot(): SelectionSnapshot<Q> {
    const phase = !this.connected || !this.input.enabled ? 'none' : this.phase === 'denied' ? 'denied' : this.input.active === false ? 'suspended' : this.phase
    const record = this.input.enabled && phase !== 'denied' && phase !== 'suspended' && this.recordCriteria === this.criteria ? this.record : undefined
    return Object.freeze({ ...this.input, enabled: this.connected && this.input.enabled, phase, record,
      acknowledged: phase === 'ready' && !this.pending && record?.status === 'ready' ? record : undefined,
      count: record?.count ?? '0', requestedRows: this.requestedRows, requestedAllFiltered: this.requestedAllFiltered,
      committedMembership: record && this.committedMembership?.revision === record.revision ? this.committedMembership : undefined, error: this.error })
  }
  private publish() { this.snapshot = this.makeSnapshot(); for (const listener of this.listeners) listener() }
  private current(generation: number) { return this.connected && !this.disposed && generation === this.generation && this.input.enabled }
  membershipScope(identity = this.input.identity): QueryKey { return this.options.membershipKey?.(identity) ?? [...remoteTableKeys.scope(identity), 'selection-membership'] }
  private retire(identity = this.input.identity) {
    this.generation++; this.forkSequence++
    for (const request of this.requests) request.abort()
    this.requests.clear(); this.fork = undefined; this.tail = Promise.resolve(); this.pending = 0
    this.record = undefined; this.recordCriteria = undefined; this.intent = undefined
    this.requestedRows = Object.freeze({}); this.requestedAllFiltered = false; this.committedMembership = undefined
    this.pageReferences = []
    this.error = undefined; this.phase = 'none'
    this.snapshot = this.makeSnapshot()
    const queryKey = this.membershipScope(identity)
    void this.queryClient.cancelQueries({ queryKey })
    this.queryClient.removeQueries({ queryKey })
  }
  /** Context/query reconciliation is internal; callers never exchange reset counters. */
  update(next: SelectionInput<Q>) {
    if (this.disposed) return
    const inputHash = hashKey([next])
    if (this.connected && inputHash === this.inputHash) return
    this.connected = true; this.inputHash = inputHash
    const criteria = this.signature(next)
    const reset = hashKey([this.input.identity.principal, this.input.identity.table]) !== hashKey([next.identity.principal, next.identity.table]) ||
      this.input.snapshotRevision !== next.snapshotRevision || this.input.enabled && !next.enabled ||
      this.options.queryPolicy === 'clear' && criteria !== this.criteria
    const previousIdentity = this.input.identity
    this.input = next
    if (reset) this.retire(previousIdentity)
    const changed = criteria !== this.criteria
    this.criteria = criteria
    if (!reset && changed && this.record) this.phase = 'pruning'
    this.publish()
    if (!reset && this.record && this.recordCriteria !== this.criteria && !this.pending && !this.fork && next.active !== false) {
      if (this.options.transport.commit) void this.commit(this.intent ?? this.newIntent())
      else void this.enqueue('pruning', async () => {})
    }
  }
  private accept(value: SelectionAcknowledgement, criteria: string) {
    if (!value || [value.handle, value.revision, value.snapshotRevision, value.queryFingerprint].some(value => typeof value !== 'string' || !value.trim()) ||
      value.snapshotRevision !== this.input.snapshotRevision || !['ready', 'capturing'].includes(value.status) || !['explicit', 'allFiltered'].includes(value.mode)) throw unavailable()
    this.record = Object.freeze({ handle: value.handle, revision: value.revision, snapshotRevision: value.snapshotRevision,
      queryFingerprint: value.queryFingerprint, mode: value.mode, status: value.status, count: decodeCount(value.count) }); this.recordCriteria = criteria
    this.publish()
  }
  private async request<T>(work: Promise<T>, generation: number, criteria: string, signal: AbortSignal): Promise<T> {
    try {
      const value = await work
      signal.throwIfAborted()
      if (!this.current(generation)) throw unavailable()
      return value
    } catch (error) { throw new RequestFailure(error, criteria) }
  }
  private failure(cause: unknown, generation: number): RemoteCommandResult<never> {
    if (!this.current(generation)) return { kind: 'superseded' }
    const error = cause instanceof RequestFailure ? cause.cause : cause
    const problem = error instanceof RemoteTableError || error instanceof ContractValidationError ? error.problem : undefined
    if (problem?.status === 403 && cause instanceof RequestFailure && cause.criteria !== this.criteria) {
      this.phase = 'error'; this.error = { message: 'Selection could not be confirmed after the context changed. Retry or clear selection.' }; this.publish()
      return { kind: 'superseded' }
    }
    if (problem?.status === 403 && (!(cause instanceof RequestFailure) || cause.criteria === this.criteria)) {
      this.retire(); this.phase = 'denied'; this.error = { message: problem.message, problem }; this.snapshot = this.makeSnapshot()
      this.options.onAccessDenied?.(new RemoteTableError(problem))
      this.publish()
    } else {
      this.phase = 'error'; this.error = { message: error instanceof Error ? error.message : 'The selection could not be confirmed. Retry selection.', ...(problem ? { problem } : {}) }; this.publish()
    }
    return problem ? { kind: 'rejected', problem } : { kind: 'rejected' }
  }
  private async reconcile(generation: number, signal: AbortSignal) {
    while (this.current(generation) && this.input.active !== false && this.record && this.recordCriteria !== this.criteria) {
      const input = this.input, criteria = this.criteria
      const value = await this.request(this.options.transport.change(input.identity, this.record, { kind: 'prune', query: input.query }, signal), generation, criteria, signal)
      this.accept(value, criteria)
    }
  }
  private enqueue(phase: 'capturing' | 'pruning' | 'clearing', work: (generation: number, signal: AbortSignal) => Promise<void>): Promise<RemoteCommandResult<SelectionAcknowledgement | undefined>> {
    if (!this.connected || this.disposed || !this.input.enabled || this.input.active === false || this.phase === 'denied') return Promise.resolve({ kind: 'rejected', problem: unavailable().problem })
    const generation = this.generation
    this.pending++; this.phase = phase; this.error = undefined; this.publish()
    const result = this.tail.then(async (): Promise<RemoteCommandResult<SelectionAcknowledgement | undefined>> => {
      if (!this.current(generation)) return { kind: 'superseded' }
      const request = new AbortController(); this.requests.add(request)
      try {
        await work(generation, request.signal)
        await this.reconcile(generation, request.signal)
        return this.current(generation) ? { kind: 'accepted', value: this.record } : { kind: 'superseded' }
      } catch (error) { return this.failure(error, generation) }
      finally {
        this.requests.delete(request)
        if (this.current(generation)) {
          this.pending--
          if (!this.pending && this.phase !== 'error') this.phase = this.record ? this.recordCriteria === this.criteria ? 'ready' : 'pruning' : 'none'
          this.publish()
        }
      }
    })
    this.tail = result
    return result
  }
  private newIntent(): SelectionIntent<Q> {
    return { basis: this.record ?? null, query: this.input.query, allFiltered: false, changes: [], rowReferences: this.input.rowReferences ?? this.pageReferences }
  }
  private async commit(intent: SelectionIntent<Q>): Promise<RemoteCommandResult<SelectionAcknowledgement | undefined>> {
    if (!this.connected || this.disposed || !this.input.enabled || this.input.active === false || !this.options.transport.commit || this.phase === 'denied') return { kind: 'rejected', problem: unavailable().problem }
    const generation = this.generation, criteria = this.signature({ ...this.input, query: intent.query }), identity = this.input.identity
    const sequence = ++this.forkSequence
    this.fork?.abort()
    const request = new AbortController(); this.fork = request; this.requests.add(request); this.intent = intent
    // Start transport in the originating gesture before subscriber rendering work.
    this.requestedRows = Object.freeze(Object.fromEntries(intent.changes.map(value => [value.rowReference, value.selected])))
    this.requestedAllFiltered = intent.allFiltered; this.phase = 'capturing'; this.error = undefined
    try {
      const work = this.options.transport.commit(identity, intent, request.signal)
      this.publish()
      const value: SelectionCommit = await this.request(work, generation, criteria, request.signal)
      if (sequence !== this.forkSequence || !this.current(generation)) return { kind: 'superseded' }
      if (!Array.isArray(value.selectedRowReferences) || new Set(value.selectedRowReferences).size !== value.selectedRowReferences.length ||
        value.selectedRowReferences.some(ref => !intent.rowReferences.includes(ref))) throw unavailable()
      this.accept(value, criteria)
      if (criteria !== this.criteria) return this.commit({ ...this.newIntent(), basis: this.record!, query: this.input.query })
      this.committedMembership = Object.freeze({ revision: value.revision, rowReferences: Object.freeze([...intent.rowReferences]), selectedRowReferences: Object.freeze([...value.selectedRowReferences]) })
      this.intent = undefined; this.requestedRows = Object.freeze({}); this.requestedAllFiltered = false; this.phase = 'ready'; this.publish()
      return { kind: 'accepted', value: this.record }
    } catch (error) { return sequence !== this.forkSequence || request.signal.aborted ? { kind: 'superseded' } : this.failure(error, generation) }
    finally { this.requests.delete(request); if (this.fork === request) this.fork = undefined }
  }
  selectAllFiltered() {
    if (this.options.transport.commit) return this.commit({ ...this.newIntent(), basis: null, allFiltered: true })
    return this.enqueue('capturing', async (generation, signal) => {
      const input = this.input, criteria = this.criteria
      if (this.record) {
        await this.request(this.options.transport.clear(input.identity, this.record, signal), generation, criteria, signal)
        this.record = undefined; this.recordCriteria = undefined
      }
      const value = await this.request(this.options.transport.create(input.identity, { mode: 'allFiltered', query: input.query, snapshotRevision: input.snapshotRevision }, signal), generation, criteria, signal)
      this.accept(value, criteria)
    })
  }
  clear(): Promise<RemoteCommandResult<SelectionAcknowledgement | undefined>> {
    if (this.options.transport.commit || this.input.active === false || !this.input.enabled) {
      this.retire(); this.publish(); return Promise.resolve({ kind: 'accepted', value: undefined })
    }
    return this.enqueue('clearing', async (generation, signal) => {
      if (this.record) await this.request(this.options.transport.clear(this.input.identity, this.record, signal), generation, this.criteria, signal)
      this.record = undefined; this.recordCriteria = undefined; this.committedMembership = undefined
    })
  }
  refresh() {
    if (this.options.transport.commit) return this.commit(this.intent ?? this.newIntent())
    return this.enqueue('pruning', async (generation, signal) => {
      if (!this.record) return
      const criteria = this.recordCriteria!
      const value = await this.request(this.options.transport.read(this.input.identity, this.record, signal), generation, this.criteria, signal)
      this.accept(value, criteria)
    })
  }
  reconcileAfterWrite(expected: SelectionAcknowledgement) {
    return this.enqueue('pruning', async (generation, signal) => {
      if (this.record?.handle !== expected.handle || this.record.revision !== expected.revision) return
      const input = this.input, criteria = this.criteria
      const value = await this.request(this.options.transport.change(input.identity, this.record,
        { kind: 'prune', query: input.query }, signal), generation, criteria, signal)
      this.accept(value, criteria)
    })
  }
  selectRow(page: SelectionPage<Q>, rowReference: string, selected: boolean) { return this.changePage(page, { kind: 'row', rowReference, selected }) }
  selectPage(page: SelectionPage<Q>, selected: boolean) { return this.changePage(page, { kind: 'page', selected }) }
  selectRange(page: SelectionPage<Q>, rowReferences: readonly string[]) { return this.changePage(page, { kind: 'range', rowReferences }) }
  private changePage(page: SelectionPage<Q>, change: Pick<SelectionChange<Q>, 'kind' | 'rowReference' | 'selected' | 'rowReferences'>) {
    try {
      if (this.intent && this.signature({ ...this.input, query: this.intent.query }) !== this.criteria) return Promise.resolve({ kind: 'rejected' as const, problem: changedPage().problem })
      page.assertCurrent()
      const refs = page.rows.map(row => row.rowReference)
      const requested = change.kind === 'row' ? [change.rowReference!] : change.kind === 'range' ? change.rowReferences! : refs
      if (!requested.length || requested.length > 5000 || requested.some(ref => !ref) || new Set(requested).size !== requested.length) throw changedPage()
      if (change.kind === 'row' && !refs.includes(change.rowReference!)) throw changedPage()
      let range: SelectionChange<Q>['range']
      if (change.kind === 'range') {
        const start = refs.indexOf(requested[0]!)
        if (start < 0 || requested.some((ref, index) => ref !== refs[start + index])) throw changedPage()
        range = { start, count: requested.length }
      }
      if (this.options.transport.commit) {
        const intent = this.intent ?? this.newIntent(), changes = new Map(intent.changes.map(value => [value.rowReference, value.selected]))
        for (const ref of requested) changes.set(ref!, change.kind === 'range' || change.selected === true)
        const pageChanges = [...intent.pageChanges ?? []]
        if (change.kind !== 'row') {
          const sameBoundary = (entry: (typeof pageChanges)[number]) => entry.page.evidence && page.evidence
            ? entry.page.evidence.boundaryId === page.evidence.boundaryId : hashKey([entry.page.query, entry.page.rows]) === hashKey([page.query, page.rows])
          const index = pageChanges.findIndex(entry => sameBoundary(entry) && entry.range?.start === range?.start && entry.range?.count === range?.count)
          if (index < 0) pageChanges.push({ page, range })
          else pageChanges[index] = { page, range }
        }
        return this.commit({ ...intent, query: this.input.query, changes: [...changes].map(([rowReference, selected]) => ({ rowReference, selected })),
          rowReferences: refs.filter((ref): ref is string => !!ref), ...(pageChanges.length ? { pageChanges } : {}) })
      }
      return this.enqueue(change.kind === 'range' || change.selected ? 'capturing' : 'pruning', async (generation, signal) => {
        page.assertCurrent()
        const input = this.input, criteria = this.criteria
        let evidence = page.evidence
        if (change.kind !== 'row' && !evidence) {
          if (!this.options.transport.acquirePage) throw unavailable()
          evidence = await this.request(this.options.transport.acquirePage(input.identity, page, signal), generation, criteria, signal)
          page.assertCurrent()
          if (!evidence) throw changedPage()
        }
        if (!this.record) {
          if (change.kind !== 'range' && !change.selected) return
          const created = await this.request(this.options.transport.create(input.identity, { mode: 'explicit', query: input.query, snapshotRevision: input.snapshotRevision }, signal), generation, criteria, signal)
          this.accept(created, criteria)
        }
        page.assertCurrent()
        const current = this.input, currentCriteria = this.criteria
        const value = await this.request(this.options.transport.change(current.identity, this.record!, { ...change, query: current.query,
          ...(change.kind === 'row' ? {} : { pageQuery: page.query, evidence: evidence! }), ...(range ? { range } : {}) }, signal), generation, currentCriteria, signal)
        this.accept(value, currentCriteria)
      })
    } catch (error) { return Promise.resolve(this.failure(error, this.generation)) }
  }
  isCurrentInput(input: SelectionInput<Q>) { return this.connected && this.signature(input) === this.criteria && input.enabled === this.input.enabled && (input.active !== false) === (this.input.active !== false) }
  get interactive() { return Boolean(this.options.transport.commit) }
  observePage(rowReferences: readonly string[]) { this.pageReferences = rowReferences }
  /** Captures scope alongside the page's own query/row lifetime, without host reset keys. */
  capturePage(page: SelectionPage<Q>): SelectionPage<Q> {
    const generation = this.generation, criteria = this.criteria
    return { ...page, assertCurrent: () => {
      if (!this.current(generation) || this.input.active === false || criteria !== this.criteria) throw changedPage()
      page.assertCurrent()
    } }
  }
  async readMembership(current: SelectionAcknowledgement, rowReferences: readonly string[], signal: AbortSignal): Promise<readonly string[]> {
    const record = this.snapshot.record, generation = this.generation, criteria = this.criteria, identity = this.input.identity
    if (!this.connected || !record || current.handle !== record.handle || current.revision !== record.revision || !this.input.enabled || this.input.active === false) throw unavailable()
    try {
      const selected = new Set<string>()
      for (let offset = 0; offset < rowReferences.length; offset += 500) {
        const refs = rowReferences.slice(offset, offset + 500)
        const values = await this.options.transport.membership(identity, record, refs, signal)
        signal.throwIfAborted()
        if (!Array.isArray(values) || values.some(value => !refs.includes(value))) throw unavailable()
        for (const value of values) selected.add(value)
      }
      return [...selected]
    } catch (error) {
      if (!signal.aborted && this.current(generation) && criteria === this.criteria && this.record?.revision === record.revision && error instanceof RemoteTableError && error.problem.status === 403)
        this.failure(new RequestFailure(error, criteria), generation)
      throw error
    }
  }
  disconnect() { this.retire(); this.connected = false; this.publish() }
  dispose() { if (!this.disposed) { this.disconnect(); this.disposed = true; this.listeners.clear() } }
}
