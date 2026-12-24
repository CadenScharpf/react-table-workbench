import { focusManager, hashKey, matchQuery, onlineManager, type QueryKey } from '@tanstack/react-query'
import { ContractValidationError, decodeQueryResult, decodeScalar, decodeTableBootstrap, decodeTableQuery,
  type ColumnDefinition, type QueryResult, type Scalar, type Sort, type TableBootstrap, type TableProblem, type TableQuery, type TableRow, type WorkingView } from '../contracts/index.js'
import { remoteTableKeys } from './queryKeys.js'
import { visibleGroups, visibleLeaves } from './grouping.js'
import { reconcileRemoteView } from './reconcileView.js'
import { WorkingStateCoordinator } from './WorkingStateCoordinator.js'
import { observeFilterValues } from './FilterValuesObserver.js'
import type { RemoteRowEdit, RowEditDraftForm, RowEditSnapshot, RowReview, RowWriteResult } from './rowEditTypes.js'
import type { RemoteRowDetails, RowDetailsSnapshot, RowFieldDraft } from './rowPanelState.js'
import { RemoteTableError, type FilterValuesModel, type RemoteBootstrap, type RemoteCommandResult, type RemoteGroupPage, type RemoteIdentity, type RemoteSnapshot, type RemoteTableOptions } from './types.js'

function immutable<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) immutable(item)
    Object.freeze(value)
  }
  return value
}
const unavailable = () => new RemoteTableError({ status: 422, code: 'unsupportedOperation', message: 'This table operation is unavailable.', recovery: 'correctInput' })
const sameRead = (left: TableQuery, right: TableQuery) =>
  hashKey([{ ...left, revision: null }]) === hashKey([{ ...right, revision: null }])
const pathKey = (path: TableQuery['groupPath']) => hashKey([path])
type Draft = RowEditDraftForm & {
  readonly version: number; readonly contextKey: string; readonly values: Readonly<Record<string, Scalar>>
  readonly rowReference: string | null; readonly precondition: string | null
  readonly policies: Readonly<Record<string, string>>
}
const contextKey = (identity: RemoteIdentity) => hashKey([identity.context])
const ownerKey = (identity: RemoteIdentity, rowKey: string) => hashKey([contextKey(identity), rowKey])
const fieldValues = (fields: Draft['fields']) => Object.fromEntries(Object.entries(fields).flatMap(([id, field]) =>
  field.parsed !== undefined && field.intent !== 'keep' ? [[id, field.parsed]] : []))
const unfinished = (draft: Draft) => draft.removedFields.length > 0 ||
  Object.values(draft.fields).some(field => field.needsReconciliation || field.errors.length > 0 || field.parsed === undefined)

/** Query owns requests/cache; this controller publishes only accepted results for its current generation. */
export class RemoteTableController {
  private state: RemoteSnapshot
  private generation = 0
  private readEpoch = 0
  private disposed = false
  private readonly listeners = new Set<() => void>()
  private readonly searchDrafts = new Set<() => void>()
  private readonly reads = new Map<string, QueryKey>()
  private readonly groupRequests = new Map<string, number>()
  private groupRequestId = 0
  private compatibleRefresh: TableQuery | undefined
  private readonly refreshingGroups = new Map<string, { path: TableQuery['groupPath']; pageIndex: number }>()
  private readonly mutations = new Set<AbortController>()
  private creating: Promise<RemoteCommandResult<{ details?: RemoteRowDetails; refreshFailed: boolean }>> | undefined
  private readonly rowCommits = new Map<string, Promise<RowWriteResult>>()
  private readonly rowDeletes = new Map<string, Promise<RowWriteResult>>()
  private readonly drafts = new Map<string, Draft>()
  private draftVersion = 0
  private identityVersion: string | null | undefined
  private rowOwnerEpoch = 0
  private workingState: WorkingStateCoordinator | undefined
  private stopListening: (() => void) | undefined
  private refreshQueued = false
  private invalidatingWrite = false
  private readonly keys
  private readonly recordKey

  constructor(private readonly options: RemoteTableOptions) {
    this.keys = options.keys ?? remoteTableKeys
    this.recordKey = options.getRecordKey ?? (row => row.renderId)
    this.state = Object.freeze({ identity: immutable({ ...options.identity, context: { ...options.identity.context } }),
      phase: 'idle', bootstrap: undefined, binding: undefined, view: undefined, query: undefined, result: undefined,
      groups: Object.freeze({}), working: undefined, pageIndex: 0, rowsEnabled: options.rowsEnabled ?? true, drafts: Object.freeze({}), error: undefined })
  }
  getSnapshot = (): RemoteSnapshot => this.state
  hasDrafts = () => this.drafts.size > 0
  discardDrafts() {
    this.drafts.clear()
    this.publish({})
  }
  /** A coordinated current operation reports the same protected-state denial as an ordinary read. */
  denyAccess(problem: Extract<import('../contracts/index.js').TableProblem, { code: 'accessDenied' }>) {
    return this.fail(new RemoteTableError(problem), this.generation)
  }
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  /** Renderer drafts retire on explicit clear/source replacement, independently of layout or background refresh. */
  registerSearchDraft = (cancel: () => void): (() => void) => { this.searchDrafts.add(cancel); return () => { this.searchDrafts.delete(cancel) } }

  private listen() {
    if (this.stopListening) return
    const refresh = () => {
      if (this.refreshQueued) return
      this.refreshQueued = true
      const generation = this.generation
      void Promise.resolve().then(() => {
        this.refreshQueued = false
        if (this.stopListening && this.isCurrent(generation)) void this.refresh()
      })
    }
    const subscriptions = [
      this.options.client.getQueryCache().subscribe(event => {
        if (event.type !== 'updated' || event.action.type !== 'invalidate' || this.invalidatingWrite) return
        const { identity, query } = this.state
        if (matchQuery({ queryKey: this.keys.bootstrap(identity), exact: true }, event.query) ||
          query && matchQuery({ queryKey: this.keys.query(identity, query), exact: true }, event.query) ||
          Object.values(this.state.groups).some(page => page.expanded && matchQuery({ queryKey: this.keys.query(identity, page.query), exact: true }, event.query))) refresh()
      }),
      focusManager.subscribe(focused => { if (focused) refresh() }),
      onlineManager.subscribe(online => { if (online) refresh() }),
    ]
    this.stopListening = () => { for (const unsubscribe of subscriptions) unsubscribe(); this.stopListening = undefined }
  }

  private publish(update: Partial<RemoteSnapshot>, notify = true) {
    const next = { ...this.state, ...update }
    const leaves = visibleLeaves(next).map(leaf => leaf.row)
    if (next.phase === 'ready' && next.bootstrap?.definition.permissions.update)
      for (const row of leaves) if (!row.permittedActions.update) this.drafts.delete(ownerKey(next.identity, this.recordKey(row)))
    const eligible = leaves.filter(row => row.permittedActions.update)
    const visibleDrafts = Object.fromEntries(eligible.flatMap(row => {
      const key = this.recordKey(row), draft = this.drafts.get(ownerKey(next.identity, key))
      return draft ? [[key, draft.values]] : []
    }))
    this.state = Object.freeze({ ...next, drafts: Object.freeze(visibleDrafts) })
    if (notify) for (const listener of this.listeners) listener()
  }
  private cancelReads() {
    this.readEpoch++
    this.groupRequests.clear()
    this.compatibleRefresh = undefined
    this.refreshingGroups.clear()
    for (const queryKey of this.reads.values()) void this.options.client.cancelQueries({ queryKey, exact: true })
    this.reads.clear()
  }
  private retire(removeCache: boolean, retiringIdentity = this.state.identity) {
    this.generation++
    this.cancelReads()
    for (const mutation of this.mutations) mutation.abort()
    this.mutations.clear()
    this.creating = undefined
    this.rowCommits.clear()
    this.rowDeletes.clear()
    if (removeCache) {
      this.rowOwnerEpoch++
      this.workingState?.disconnect(); this.workingState = undefined
      this.options.client.removeQueries({ queryKey: this.keys.scope(retiringIdentity) })
    }
  }
  private isCurrent(generation: number, readEpoch?: number): boolean {
    return !this.disposed && generation === this.generation && (readEpoch === undefined || readEpoch === this.readEpoch)
  }
  private async fetch<T>(queryKey: QueryKey, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const hash = hashKey(queryKey)
    this.reads.set(hash, queryKey)
    try { return await this.options.client.fetchQuery({ queryKey, queryFn: ({ signal }) => work(signal), staleTime: 0, retry: false }) }
    finally { if (this.reads.get(hash) === queryKey) this.reads.delete(hash) }
  }
  private fail(error: unknown, generation: number, readEpoch?: number): RemoteCommandResult<never> {
    if (!this.isCurrent(generation, readEpoch)) return { kind: 'superseded' }
    const problem = error instanceof RemoteTableError || error instanceof ContractValidationError ? error.problem : undefined
    if (problem?.status === 403) {
      const retiringIdentity = this.state.identity
      this.drafts.clear()
      this.stopListening?.()
      this.publish({ phase: 'denied', bootstrap: undefined, binding: undefined, view: undefined, query: undefined, result: undefined,
        groups: Object.freeze({}), working: undefined, pageIndex: 0, error: { message: problem.message, problem } }, false)
      this.retire(true, retiringIdentity)
      this.publish({})
    } else this.publish({ phase: 'error', result: undefined, groups: Object.freeze({}),
      error: problem ? { message: problem.message, problem } : { message: 'The table request could not be completed. Try again.' } })
    return problem ? { kind: 'rejected', problem } : { kind: 'rejected' }
  }
  private reconcileDrafts() {
    const definition = this.state.bootstrap?.definition
    const allowed = new Map(definition?.columns.filter(column => column.editable).map(column => [column.id, column]))
    for (const [key, draft] of this.drafts) {
      if (!definition?.permissions.update) { this.drafts.delete(key); continue }
      if (draft.contextKey !== contextKey(this.state.identity)) continue
      const fields = { ...draft.fields }, policies = { ...draft.policies }, removedFields = [...draft.removedFields]
      let changed = false
      for (const [id, field] of Object.entries(draft.fields)) {
        const column = allowed.get(id)
        if (!column) {
          delete fields[id]; delete policies[id]; removedFields.push(id); changed = true
          continue
        }
        const current = this.fieldPolicy(column)
        if (policies[id] !== current) {
          fields[id] = { ...field, parsed: undefined, needsReconciliation: true, errors: ['Review this value under the current field rules.'] }
          policies[id] = current; changed = true
        }
      }
      if (changed) this.drafts.set(key, immutable({ ...draft, fields, policies, removedFields, values: fieldValues(fields),
        version: ++this.draftVersion, requiresReview: true, problem: undefined }))
    }
  }

  private fieldPolicy(column: ColumnDefinition) {
    return hashKey([column.kind, column.nullable, column.maxLength, column.precision, column.scale, column.minimum, column.maximum,
      this.options.getFieldPolicy?.(column.id, this.state.binding)])
  }

  load = (): Promise<RemoteCommandResult<QueryResult | undefined>> => this.read(false)
  refresh = (): Promise<RemoteCommandResult<QueryResult | undefined>> => this.read(true)
  private async read(refreshBootstrap: boolean, retainPresentation = refreshBootstrap): Promise<RemoteCommandResult<QueryResult | undefined>> {
    if (this.disposed) return { kind: 'superseded' }
    this.listen()
    const originalQuery = this.state.query, originalResult = this.state.result
    const refreshPage = retainPresentation && (this.state.phase === 'ready' || this.compatibleRefresh) ? originalQuery : undefined
    const refreshGroups = refreshPage ? [...this.refreshingGroups.values(), ...Object.values(this.state.groups)
      .filter(page => page.expanded).map(page => ({ path: page.query.groupPath, pageIndex: page.pageIndex }))] : []
    this.cancelReads()
    this.compatibleRefresh = refreshPage
    for (const page of refreshGroups) this.refreshingGroups.set(pathKey(page.path), page)
    const generation = this.generation, epoch = this.readEpoch, identity = this.state.identity
    const previous = this.state.bootstrap, saved = this.state.view
    try {
      if (!previous || refreshBootstrap) {
        // Same-owner refresh keeps mounted detail drafts inert; context/principal changes already retired these rows.
        this.publish({ phase: 'bootstrapping', groups: Object.freeze({}), error: undefined })
        const accepted = await this.fetch(this.keys.bootstrap(identity), async signal => {
          const response = await this.options.transport.bootstrap(identity, signal)
          const envelope = response && typeof response === 'object' && 'bootstrap' in response ? response : { bootstrap: response, binding: undefined }
          return immutable({ bootstrap: decodeTableBootstrap(envelope.bootstrap), binding: envelope.binding })
        })
        if (!this.isCurrent(generation, epoch)) return { kind: 'superseded' }
        const bootstrap = accepted.bootstrap
        if (bootstrap.definition.id !== identity.table || !bootstrap.definition.permissions.read)
          throw new RemoteTableError({ status: 403, code: 'accessDenied', message: 'Table access is denied.', recovery: 'reauthenticate' })
        if (this.identityVersion !== undefined && this.identityVersion !== bootstrap.definition.identityVersion) { this.drafts.clear(); this.rowOwnerEpoch++ }
        this.identityVersion = bootstrap.definition.identityVersion
        this.publish({ bootstrap, binding: accepted.binding, view: immutable(saved ? reconcileRemoteView(saved, bootstrap) : bootstrap.working.view),
          ...(previous?.revision !== bootstrap.revision ? { result: undefined, query: undefined } : {}) })
        const initialized = Boolean(this.workingState)
        this.restoreWorkingState(bootstrap)
        // Policy reconciliation retains pending edits without retrying a failed write in the background.
        if (initialized && hashKey([saved]) !== hashKey([this.state.view])) this.workingState?.offer(this.state.view!, undefined, false)
        this.reconcileDrafts()
      }
      const bootstrap = this.state.bootstrap!, view = this.state.view!
      if (!this.state.rowsEnabled) {
        this.publish({ phase: 'ready', result: undefined, query: undefined })
        return { kind: 'accepted', value: undefined }
      }
      const query = immutable(decodeTableQuery({ revision: bootstrap.revision, context: identity.context,
        offset: this.state.pageIndex * view.pageSize, limit: view.pageSize, sorts: view.sorts, globalSearch: view.globalSearch,
        columnFilters: view.columnFilters, advancedFilter: view.advancedFilter, groupBy: view.groupBy, aggregates: view.aggregates, groupPath: [] }, bootstrap.definition.columns, bootstrap.definition.limits))
      const samePage = hashKey([originalQuery]) === hashKey([query])
      const sameRows = originalResult?.kind === 'rows' && originalQuery &&
        hashKey([{ ...originalQuery, offset: 0, limit: 0 }]) === hashKey([{ ...query, offset: 0, limit: 0 }])
      // Same-criteria paging keeps only an inert presentation. Operations still require the current accepted page.
      const retained = originalResult?.revision === query.revision && (samePage || sameRows) ? originalResult : undefined
      if (!this.compatibleRefresh || !sameRead(this.compatibleRefresh, query)) {
        this.compatibleRefresh = undefined
        this.refreshingGroups.clear()
      }
      this.publish({ phase: 'loading', query, result: retained, groups: Object.freeze({}), error: undefined })
      const result = await this.fetch(this.keys.query(identity, query), async signal => immutable(decodeQueryResult(
        await this.options.transport.query(identity, query, signal), bootstrap.definition.columns, bootstrap.definition.limits)))
      if (!this.isCurrent(generation, epoch)) return { kind: 'superseded' }
      this.validateResult(result, query)
      const groups = this.restoreExpandedPages(result, query)
      this.compatibleRefresh = undefined
      this.publish({ phase: 'ready', result, groups, error: undefined })
      await this.reloadExpandedPages(groups)
      if (!this.isCurrent(generation, epoch)) return { kind: 'superseded' }
      return { kind: 'accepted', value: result }
    } catch (error) { return this.fail(error, generation, epoch) }
  }

  private restoreWorkingState(bootstrap: TableBootstrap) {
    if (this.workingState) {
      this.workingState.updateMetadata({ bootstrap, binding: this.state.binding })
      return
    }
    const { principal, table } = this.state.identity
    this.workingState = new WorkingStateCoordinator({ principal, table }, { bootstrap, binding: this.state.binding }, this.options.workingState, {
      publish: working => this.publish({ working }), baseline: () => this.state.bootstrap!.baseline,
      apply: (view, metadata) => this.applyWorkingView(view, metadata),
      denied: problem => { this.fail(new RemoteTableError(problem), this.generation) },
    })
  }
  /** Applies an acknowledged/resolved document without starting another persistence write. */
  private applyWorkingView(view: WorkingView, metadata?: RemoteBootstrap): Promise<RemoteCommandResult<QueryResult | undefined>> {
    let bootstrap = this.state.bootstrap
    if (metadata) {
      bootstrap = immutable(decodeTableBootstrap(metadata.bootstrap))
      if (bootstrap.definition.id !== this.state.identity.table || !bootstrap.definition.permissions.read)
        throw new RemoteTableError({ status: 403, code: 'accessDenied', message: 'Table access is denied.', recovery: 'reauthenticate' })
      if (this.identityVersion !== undefined && this.identityVersion !== bootstrap.definition.identityVersion) { this.drafts.clear(); this.rowOwnerEpoch++ }
      this.identityVersion = bootstrap.definition.identityVersion
    }
    if (!bootstrap) return Promise.resolve(this.reject(unavailable()))
    const next = immutable(reconcileRemoteView(view, bootstrap))
    for (const cancel of this.searchDrafts) cancel()
    if (!metadata) return this.setView(next, 0, false)
    this.publish({ bootstrap, ...(metadata ? { binding: immutable(metadata.binding) } : {}), view: next,
      pageIndex: 0, result: undefined, query: undefined, groups: Object.freeze({}), error: undefined })
    this.reconcileDrafts()
    this.workingState?.updateMetadata({ bootstrap, binding: this.state.binding })
    return this.load()
  }
  applySavedView(view: WorkingView, sourceSavedViewId: string | null): Promise<RemoteCommandResult<QueryResult | undefined>> {
    if (!this.workingState || sourceSavedViewId !== null && (typeof sourceSavedViewId !== 'string' || !sourceSavedViewId.trim()))
      return Promise.resolve(this.reject(unavailable()))
    try {
      const applied = this.applyWorkingView(view)
      this.workingState.offer(this.state.view!, sourceSavedViewId)
      return applied
    } catch (error) { return Promise.resolve(this.reject(error)) }
  }
  flushWorkingState() { return this.workingState?.flush() ?? Promise.resolve(this.reject(unavailable())) }
  retryWorkingState() { return this.workingState?.retry() ?? Promise.resolve(this.reject(unavailable())) }
  resetToSourceSavedView() { return this.workingState?.resetSource() ?? Promise.resolve(this.reject(unavailable())) }
  resolveCurrentDefaults() { return this.workingState?.resetDefaults() ?? Promise.resolve(this.reject(unavailable())) }
  async reviewWorkingState(): Promise<RemoteCommandResult> {
    const owner = this.workingState
    if (!owner) return this.reject(unavailable())
    const refreshed = await this.refresh()
    if (refreshed.kind !== 'accepted') return refreshed
    if (owner !== this.workingState || !this.state.bootstrap) return { kind: 'superseded' }
    owner.review(this.state.bootstrap.working)
    return { kind: 'accepted', value: undefined }
  }

  private validateResult(result: QueryResult, query: TableQuery) {
    if (result.revision !== query.revision || result.offset !== query.offset || result.limit !== query.limit)
      throw new RemoteTableError({ status: 409, code: 'staleSnapshot', message: 'The table changed. Refresh and retry.', recovery: 'refresh' })
    if (result.kind === 'rows') {
      const keys = result.rows.map(this.recordKey)
      if (keys.some(key => !key) || new Set(keys).size !== keys.length) throw unavailable()
    } else {
      for (const group of result.groups) {
        if (group.path.length !== query.groupPath.length + 1 ||
          hashKey([group.path.slice(0, -1)]) !== hashKey([query.groupPath]) ||
          group.path.at(-1)?.columnId !== query.groupBy[query.groupPath.length]) throw unavailable()
      }
    }
  }

  /** Only groups returned by the currently visible authorized tree can be opened. */
  toggleGroup(key: string): Promise<RemoteCommandResult<QueryResult | undefined>> {
    const group = visibleGroups(this.state).find(group => group.key === key)
    if (!group) return Promise.resolve(this.reject(unavailable()))
    const current = this.state.groups[key]
    if (current?.expanded) {
      this.clearGroupBranch(key)
      return Promise.resolve({ kind: 'accepted', value: undefined })
    }
    return this.readGroup(key, current?.pageIndex ?? 0)
  }
  setGroupPage(key: string, pageIndex: number): Promise<RemoteCommandResult<QueryResult | undefined>> {
    if (!Number.isSafeInteger(pageIndex) || pageIndex < 0 || !this.state.groups[key]?.expanded)
      return Promise.resolve(this.reject(unavailable()))
    const result = this.state.groups[key]!.result
    if (result) {
      const count = BigInt(result.kind === 'groups' ? result.siblingGroupCount : result.filteredRowCount)
      if (pageIndex > 0 && BigInt(pageIndex) * BigInt(result.limit) >= count) return Promise.resolve(this.reject(unavailable()))
    }
    return this.readGroup(key, pageIndex)
  }
  private clearGroupBranch(key: string) {
    const current = this.state.groups[key]
    if (!current) return
    const prefix = current.query.groupPath
    this.forgetRefreshingBranch(prefix)
    const cancelled = Object.entries(this.state.groups).filter(([, page]) => page.query.groupPath.length >= prefix.length &&
      hashKey([page.query.groupPath.slice(0, prefix.length)]) === hashKey([prefix]))
    const groups = { ...this.state.groups }
    for (const [id] of cancelled) { delete groups[id]; this.groupRequests.delete(id) }
    groups[key] = Object.freeze({ ...current, expanded: false, result: undefined, error: undefined })
    this.publish({ groups: Object.freeze(groups) })
    for (const [, page] of cancelled) void this.options.client.cancelQueries({ queryKey: this.keys.query(this.state.identity, page.query), exact: true })
  }
  private forgetRefreshingBranch(prefix: TableQuery['groupPath']) {
    for (const [key, plan] of this.refreshingGroups) {
      if (pathKey(plan.path.slice(0, prefix.length)) === pathKey(prefix)) this.refreshingGroups.delete(key)
    }
  }

  private restoreExpandedPages(result: QueryResult, parent: TableQuery): Readonly<Record<string, RemoteGroupPage>> {
    const prefix = parent.groupPath, prefixKey = pathKey(prefix)
    const children = result.kind === 'groups' ? result.groups : []
    const childPaths = new Set(children.map(group => pathKey(group.path)))
    this.refreshingGroups.delete(prefixKey)
    for (const [key, plan] of this.refreshingGroups) {
      if (pathKey(plan.path.slice(0, prefix.length)) === prefixKey &&
          !childPaths.has(pathKey(plan.path.slice(0, prefix.length + 1)))) this.refreshingGroups.delete(key)
    }
    return Object.freeze(Object.fromEntries(children.flatMap(group => {
      const plan = this.refreshingGroups.get(pathKey(group.path))
      return plan ? [[group.key, Object.freeze({ expanded: true, pageIndex: plan.pageIndex, phase: 'loading' as const,
        query: immutable({ ...parent, offset: plan.pageIndex * parent.limit, groupPath: group.path }), result: undefined, error: undefined })]] : []
    })))
  }

  private async reloadExpandedPages(pages: Readonly<Record<string, RemoteGroupPage>>) {
    await Promise.all(Object.entries(pages).map(([key, page]) =>
      this.state.groups[key] === page ? this.readGroup(key, page.pageIndex, true) : undefined))
  }

  private async readGroup(key: string, pageIndex: number, restoring = false): Promise<RemoteCommandResult<QueryResult | undefined>> {
    const group = visibleGroups(this.state).find(group => group.key === key)
    const { bootstrap, query: root, identity } = this.state
    if (!group || !bootstrap || !root || this.state.phase !== 'ready') return this.reject(unavailable())
    if (!restoring && this.state.groups[key]?.expanded) this.clearGroupBranch(key)
    const query = immutable(decodeTableQuery({ ...root, offset: pageIndex * root.limit, groupPath: group.path }, bootstrap.definition.columns, bootstrap.definition.limits))
    const generation = this.generation, epoch = this.readEpoch, request = ++this.groupRequestId
    this.groupRequests.set(key, request)
    const current = () => this.isCurrent(generation, epoch) && this.groupRequests.get(key) === request
    this.publish({ groups: Object.freeze({ ...this.state.groups, [key]: Object.freeze({ expanded: true, pageIndex, phase: 'loading', query, result: undefined, error: undefined }) }) })
    try {
      const result = await this.fetch(this.keys.query(identity, query), async signal => immutable(decodeQueryResult(
        await this.options.transport.query(identity, query, signal), bootstrap.definition.columns, bootstrap.definition.limits)))
      if (!current()) return { kind: 'superseded' }
      this.validateResult(result, query)
      const children = this.restoreExpandedPages(result, query)
      this.publish({ groups: Object.freeze({ ...this.state.groups, ...children, [key]: Object.freeze({ expanded: true, pageIndex, phase: 'ready', query, result, error: undefined }) }) })
      await this.reloadExpandedPages(children)
      if (!current()) return { kind: 'superseded' }
      return { kind: 'accepted', value: result }
    } catch (error) {
      if (!current()) return { kind: 'superseded' }
      this.forgetRefreshingBranch(query.groupPath)
      const problem = error instanceof RemoteTableError || error instanceof ContractValidationError ? error.problem : undefined
      if (problem?.status === 403) return this.fail(error, generation, epoch)
      this.publish({ groups: Object.freeze({ ...this.state.groups, [key]: Object.freeze({ expanded: true, pageIndex, phase: 'error', query, result: undefined,
        error: { message: problem?.message ?? 'The group could not be loaded. Try again.', ...(problem ? { problem } : {}) } }) }) })
      return problem ? { kind: 'rejected', problem } : { kind: 'rejected' }
    } finally { if (this.groupRequests.get(key) === request) this.groupRequests.delete(key) }
  }

  async setIdentity(identity: RemoteIdentity, rowsEnabled = this.state.rowsEnabled): Promise<RemoteCommandResult<QueryResult | undefined>> {
    if (hashKey([identity]) === hashKey([this.state.identity])) {
      if (rowsEnabled === this.state.rowsEnabled && this.state.phase !== 'idle') return { kind: 'accepted', value: this.state.result }
      this.publish({ rowsEnabled })
      return this.load()
    }
    const retiringIdentity = this.state.identity
    const protectedChange = identity.principal !== this.state.identity.principal || identity.table !== this.state.identity.table
    if (protectedChange) { this.drafts.clear(); this.identityVersion = undefined }
    this.publish({ identity: immutable({ ...identity, context: { ...identity.context } }), phase: 'idle', bootstrap: undefined, binding: undefined,
      view: protectedChange ? undefined : this.state.view, ...(protectedChange ? { working: undefined } : {}),
      result: undefined, query: undefined, groups: Object.freeze({}), pageIndex: 0, rowsEnabled, error: undefined }, false)
    this.retire(protectedChange, retiringIdentity)
    this.publish({})
    return this.load()
  }
  setContext(context: RemoteIdentity['context']) { return this.setIdentity({ ...this.state.identity, context }) }
  async setRowsEnabled(enabled: boolean): Promise<RemoteCommandResult<QueryResult | undefined>> {
    if (!enabled) { this.publish({ rowsEnabled: false, phase: this.state.bootstrap ? 'ready' : 'idle', result: undefined, query: undefined, groups: Object.freeze({}) }); this.cancelReads(); return { kind: 'accepted', value: undefined } }
    this.publish({ rowsEnabled: true })
    return this.load()
  }
  private async setView(view: WorkingView, pageIndex = 0, persist = true) {
    const definition = this.state.bootstrap?.definition
    if (!definition) return this.reject(unavailable())
    let query: TableQuery
    try {
      query = decodeTableQuery({ revision: this.state.bootstrap!.revision, context: this.state.identity.context, offset: pageIndex * view.pageSize,
        limit: view.pageSize, sorts: view.sorts, globalSearch: view.globalSearch, columnFilters: view.columnFilters,
        advancedFilter: view.advancedFilter, groupBy: view.groupBy, aggregates: view.aggregates, groupPath: [] }, definition.columns, definition.limits)
    } catch (error) { return this.reject(error) }
    const unchanged = this.state.query !== undefined && hashKey([this.state.query]) === hashKey([query])
    const changed = hashKey([this.state.view]) !== hashKey([view])
    this.publish({ view: immutable(view), pageIndex })
    if (changed && persist) this.workingState?.offer(this.state.view!)
    if (unchanged) return { kind: 'accepted' as const, value: this.state.result }
    return this.load()
  }
  setSort(sorts: readonly Sort[]) {
    if (!this.state.view || !this.state.bootstrap?.definition.capabilities.sorting) return Promise.resolve(this.reject(unavailable()))
    return this.setView({ ...this.state.view, sorts })
  }
  setPage(pageIndex: number) {
    if (!Number.isSafeInteger(pageIndex) || pageIndex < 0 || !this.state.view) return Promise.resolve(this.reject(unavailable()))
    return this.setView(this.state.view, pageIndex)
  }
  setPageSize(pageSize: number) {
    if (!this.state.view) return Promise.resolve(this.reject(unavailable()))
    return this.setView({ ...this.state.view, pageSize })
  }
  supportsFilterValues(columnId: string) {
    const definition = this.state.bootstrap?.definition
    return !!(this.options.transport.filterValues && definition?.capabilities.filtering &&
      definition.columns.some(column => column.id === columnId && column.filterValuesSupported && column.filterOperators.includes('in')))
  }

  /** The host submits creation through its source. Only a refreshed displayed record can open Details. */
  createRow(values: Readonly<Record<string, Scalar>>, create: (identity: RemoteIdentity, definition: TableBootstrap['definition'],
    values: Readonly<Record<string, Scalar>>, signal: AbortSignal) => Promise<string | undefined>) {
    if (this.creating) return this.creating
    const { bootstrap, identity, phase, rowsEnabled } = this.state
    if (!bootstrap?.definition.permissions.create || phase !== 'ready' || !rowsEnabled) return Promise.resolve(this.reject(unavailable()))
    const generation = this.generation
    const cancellation = new AbortController()
    this.mutations.add(cancellation)
    const work = async (): Promise<RemoteCommandResult<{ details?: RemoteRowDetails; refreshFailed: boolean }>> => {
      try {
        const accepted = Object.fromEntries(Object.entries(values).map(([id, value]) => {
          const column = bootstrap.definition.columns.find(column => column.id === id && column.editable)
          if (!column) throw unavailable()
          return [id, decodeScalar(value, column)]
        }))
        const renderId = await create(identity, bootstrap.definition, accepted, cancellation.signal)
        if (!this.isCurrent(generation)) return { kind: 'superseded' }
        const refreshed = await this.refreshConfirmedWrite(generation, identity)
        if (refreshed.kind !== 'accepted') return refreshed
        const row = renderId && !refreshed.refreshFailed && bootstrap.definition.identityVersion === this.identityVersion ?
          visibleLeaves(this.state).find(leaf => leaf.row.renderId === renderId)?.row : undefined
        return { kind: 'accepted', value: { details: row ? this.beginRowDetails(row) : undefined, refreshFailed: !!refreshed.refreshFailed } }
      } catch (error) {
        if (!this.isCurrent(generation)) return { kind: 'superseded' }
        if (error instanceof RemoteTableError && error.problem.status === 403) return this.fail(error, generation)
        return this.reject(error)
      } finally { this.mutations.delete(cancellation) }
    }
    const operation = work().finally(() => { if (this.creating === operation) this.creating = undefined })
    this.creating = operation
    return operation
  }
  observeFilterValues(columnId: string, search: string, limit = 100): FilterValuesModel {
    const { bootstrap, binding, identity, query } = this.state
    const read = this.options.transport.filterValues
    if (!bootstrap || !query || !read || !this.supportsFilterValues(columnId) || typeof search !== 'string' ||
        search.length > bootstrap.definition.limits.searchLength || !Number.isInteger(limit) || limit < 1 || limit > 100) throw unavailable()
    const column = bootstrap.definition.columns.find(column => column.id === columnId)!
    const normalize = (query: TableQuery): TableQuery => ({ revision: query.revision, context: query.context, offset: 0,
      limit: Math.min(50, bootstrap.definition.limits.pageSize), sorts: [], groupBy: [], aggregates: [], groupPath: [],
      globalSearch: query.globalSearch, columnFilters: query.columnFilters.filter(filter => filter.columnId !== columnId), advancedFilter: query.advancedFilter })
    const requested = immutable(normalize(query)), signature = hashKey([requested]), generation = this.generation
    const current = () => this.isCurrent(generation) && this.state.bootstrap?.revision === bootstrap.revision &&
      !!this.state.query && hashKey([normalize(this.state.query)]) === signature
    return observeFilterValues({ client: this.options.client,
      key: [...this.keys.scope(identity), 'filter-values', columnId, requested, search, limit], current, subscribeScope: this.subscribe,
      read: async (offset, signal, active) => {
        if (!current() || offset > 1_000_000) throw unavailable()
        try {
          const page = await read(identity, { columnId, query: requested, search, offset, limit }, signal, { bootstrap, binding })
          signal.throwIfAborted()
          if (!page || !Array.isArray(page.values) || page.values.length > limit || typeof page.hasMore !== 'boolean' || page.hasMore && !page.values.length)
            throw new RemoteTableError({ status: 422, code: 'validationFailed', message: 'The source returned invalid filter values.', recovery: 'correctInput' })
          return immutable({ values: page.values.map(value => decodeScalar(value, column)), hasMore: page.hasMore })
        } catch (error) {
          if (active() && current() && !signal.aborted && error instanceof RemoteTableError && error.problem.status === 403)
            this.fail(error, generation)
          throw error
        }
      },
    })
  }
  clearFilters() {
    if (!this.state.view) return Promise.resolve(this.reject(unavailable()))
    for (const cancel of this.searchDrafts) cancel()
    return this.setWorkingView(view => ({ ...view, globalSearch: '', columnFilters: [], advancedFilter: null }))
  }
  setWorkingView(view: WorkingView | ((current: WorkingView) => WorkingView), pageIndex?: number) {
    if (!this.state.bootstrap) return Promise.resolve(this.reject(unavailable()))
    try {
      const next = reconcileRemoteView(typeof view === 'function' ? view(this.state.view ?? this.state.bootstrap.working.view) : view, this.state.bootstrap)
      const execution = (value: WorkingView) => [value.sorts, value.groupBy, value.aggregates, value.globalSearch,
        value.columnFilters, value.advancedFilter, value.pageSize]
      const unchanged = this.state.view && hashKey(execution(this.state.view)) === hashKey(execution(next))
      return this.setView(next, pageIndex ?? (unchanged ? this.state.pageIndex : 0))
    }
    catch (error) { return Promise.resolve(this.reject(error)) }
  }
  private reject(error: unknown): RemoteCommandResult<never> {
    return error instanceof RemoteTableError || error instanceof ContractValidationError
      ? { kind: 'rejected', problem: error.problem } : { kind: 'rejected' }
  }

  private acceptsDisplayedRow(origin: TableRow) {
    return this.state.phase === 'ready' && this.state.rowsEnabled &&
      visibleLeaves(this.state).some(leaf => leaf.row === origin)
  }

  /** Capture read access from an accepted object, never from a supplied key or handle string. */
  beginRowDetails(origin: TableRow): RemoteRowDetails {
    const accepted = this.state.phase === 'ready' && this.state.rowsEnabled && this.state.bootstrap?.definition.permissions.read
      ? visibleLeaves(this.state).find(leaf => leaf.row === origin) : undefined
    const owner = this.state.identity
    const branch = accepted?.groupKey ? this.state.groups[accepted.groupKey]?.query.groupPath : undefined
    const originBranch = branch && pathKey(branch)
    const epoch = accepted ? this.rowOwnerEpoch : -1
    const key = accepted && this.state.bootstrap?.definition.identityVersion ? this.options.getRecordKey?.(origin) : undefined
    let previous: RemoteSnapshot | undefined, previousEpoch = -1
    let snapshot: RowDetailsSnapshot = Object.freeze({ phase: 'pending' })
    let confirmed = origin
    let closed = !accepted
    const getSnapshot = (): RowDetailsSnapshot => {
      if (previous === this.state && previousEpoch === this.rowOwnerEpoch) return snapshot
      previous = this.state; previousEpoch = this.rowOwnerEpoch
      const definition = this.state.bootstrap?.definition
      if (closed || epoch !== this.rowOwnerEpoch || owner !== this.state.identity || this.disposed || this.state.phase === 'denied')
        return snapshot = Object.freeze({ phase: 'retired' })
      if (!this.state.rowsEnabled || !definition?.permissions.read || this.state.phase === 'error') {
        closed = true
        return snapshot = Object.freeze({ phase: 'ineligible' })
      }
      const compatible = key !== undefined && (originBranch === undefined ? !!this.compatibleRefresh : this.refreshingGroups.has(originBranch))
      if (compatible) return snapshot = Object.freeze({ phase: 'refreshing', current: confirmed, definition,
        canEdit: false, canDelete: false, draftAvailable: false })
      if (this.state.phase !== 'ready') {
        if (key === undefined) { closed = true; return snapshot = Object.freeze({ phase: 'retired' }) }
        return snapshot = Object.freeze({ phase: 'pending' })
      }
      const current = visibleLeaves(this.state).find(leaf => {
        const candidateBranch = leaf.groupKey ? this.state.groups[leaf.groupKey]?.query.groupPath : undefined
        return (candidateBranch && pathKey(candidateBranch)) === originBranch &&
          (key === undefined ? leaf.row === origin : this.recordKey(leaf.row) === key)
      })?.row
      if (!current) { closed = true; return snapshot = Object.freeze({ phase: 'ineligible' }) }
      confirmed = current
      const conditional = key !== undefined && Boolean(current.rowReference && current.mutationPrecondition)
      const canEdit = conditional && definition.permissions.update && current.permittedActions.update && Boolean(this.options.transport.patch)
      const canDelete = conditional && definition.permissions.delete && current.permittedActions.delete && Boolean(this.options.transport.remove)
      return snapshot = Object.freeze({ phase: 'eligible', current, definition, canEdit, canDelete,
        draftAvailable: canEdit && key !== undefined && this.drafts.has(ownerKey(owner, key)) })
    }
    return Object.freeze({
      subscribe: this.subscribe,
      getSnapshot,
      beginEdit: () => {
        const current = getSnapshot()
        return current.phase === 'eligible' && current.canEdit ? this.beginRowEdit(current.current) : undefined
      },
      confirmDelete: () => {
        const captured = getSnapshot()
        if (key === undefined || captured.phase !== 'eligible' || !captured.canDelete) return undefined
        return () => {
          const current = getSnapshot()
          return current.phase === 'eligible' && current.canDelete ? this.removeRow(key, captured.current) :
            Promise.resolve(this.reject(unavailable()))
        }
      },
    })
  }

  /** Bind only an accepted record. Identity and conditional write provenance never belong to the editor. */
  beginRowEdit(origin: TableRow): RemoteRowEdit {
    const accepted = this.acceptsDisplayedRow(origin)
    const epoch = accepted ? this.rowOwnerEpoch : -1, key = accepted ? this.recordKey(origin) : ''
    const originContext = contextKey(this.state.identity)
    const draftOwner = ownerKey(this.state.identity, key)
    const reviews = new WeakMap<RowReview, { generation: number; row: TableRow; draftVersion: number | undefined }>()
    let previous: RemoteSnapshot | undefined, previousEpoch = -1
    let snapshot: RowEditSnapshot = Object.freeze({ phase: 'retired' })
    const getSnapshot = (): RowEditSnapshot => {
      if (previous === this.state && previousEpoch === this.rowOwnerEpoch) return snapshot
      previous = this.state; previousEpoch = this.rowOwnerEpoch
      if (epoch !== this.rowOwnerEpoch || this.disposed || this.state.phase === 'denied')
        return snapshot = Object.freeze({ phase: 'retired' })
      const current = this.state.phase === 'ready' && this.state.rowsEnabled && this.options.getRecordKey && contextKey(this.state.identity) === originContext
        ? visibleLeaves(this.state).find(leaf => this.recordKey(leaf.row) === key)?.row : undefined
      const permissions = this.state.bootstrap?.definition.permissions
      const canUpdate = permissions?.update && current?.permittedActions.update
      const draft = canUpdate ? this.drafts.get(draftOwner) : undefined
      snapshot = current && (canUpdate || permissions?.delete && current.permittedActions.delete)
        ? Object.freeze({ phase: 'eligible', current, draft: draft?.values, ...(draft ? { form: draft } : {}) })
        : Object.freeze({ phase: 'ineligible' })
      return snapshot
    }
    const guard = (): Exclude<RemoteCommandResult, { kind: 'accepted' }> | undefined => {
      const state = getSnapshot()
      return state.phase === 'retired' ? { kind: 'superseded' } : state.phase === 'ineligible' ?
        { kind: 'rejected', problem: unavailable().problem } : undefined
    }
    const reviewed = (review: RowReview) => {
      const captured = reviews.get(review), current = getSnapshot().current
      return captured && captured.generation === this.generation && current === captured.row &&
        captured.draftVersion === this.drafts.get(draftOwner)?.version ? captured.row : undefined
    }
    const write = (remove: boolean, options?: { readonly reviewed: RowReview }): Promise<RowWriteResult> => {
      const stopped = guard()
      if (stopped) return Promise.resolve(stopped)
      const pending = (remove ? this.rowDeletes : this.rowCommits).get(key)
      if (pending) return pending
      const row = options ? reviewed(options.reviewed) : undefined
      if (options && !row) return Promise.resolve(this.reject(new RemoteTableError({ status: 412, code: 'preconditionFailed',
        recovery: 'reload', message: 'The reviewed row changed. Reload it for review before retrying.' })))
      if (!remove && row) {
        const result = this.rebaseDraft(key)
        if (result.kind !== 'accepted') return Promise.resolve(result)
      }
      return remove ? this.removeRow(key, row ?? (this.drafts.has(draftOwner) ? undefined : origin)) : this.commitDraft(key)
    }
    const edit: RemoteRowEdit = Object.freeze({
      subscribe: this.subscribe, getSnapshot,
      change: (values: Readonly<Record<string, Scalar>>) => {
        const stopped = guard()
        if (stopped) return stopped
        try {
          this.setDraftFields(key, Object.fromEntries(Object.entries(values).map(([id, value]): [string, RowFieldDraft] => [id, {
            raw: value.kind === 'null' ? '' : String(value.value), parsed: value, intent: value.kind === 'null' ? 'clear' : 'set',
            touched: true, dirty: true, errors: [],
          }])))
          return { kind: 'accepted' as const, value: undefined }
        }
        catch (error) { return this.reject(error) }
      },
      changeField: (id: string, field: RowFieldDraft) => {
        const stopped = guard()
        if (stopped) return stopped
        try { this.setDraftFields(key, { [id]: field }); return { kind: 'accepted' as const, value: undefined } }
        catch (error) { return this.reject(error) }
      },
      discardField: (id: string) => {
        const stopped = guard()
        if (stopped) return stopped
        const draft = this.drafts.get(draftOwner)
        if (draft) {
          const fields = { ...draft.fields }, policies = { ...draft.policies }
          delete fields[id]; delete policies[id]
          const removedFields = draft.removedFields.filter(field => field !== id)
          if (!Object.keys(fields).length && !removedFields.length) this.drafts.delete(draftOwner)
          else this.drafts.set(draftOwner, immutable({ ...draft, fields, policies, removedFields, problem: undefined,
            values: fieldValues(fields), version: ++this.draftVersion }))
          this.publish({})
        }
        return { kind: 'accepted' as const, value: undefined }
      },
      setProblem: (problem: TableProblem | undefined) => {
        if (guard()) return
        const draft = this.drafts.get(draftOwner)
        if (draft) {
          this.drafts.set(draftOwner, immutable({ ...draft, problem,
            requiresReview: draft.requiresReview || problem?.status === 412 }))
          this.publish({})
        }
      },
      discard: () => {
        const stopped = guard()
        if (stopped) return stopped
        this.discardDraft(key)
        return { kind: 'accepted' as const, value: undefined }
      },
      review: async () => {
        const stopped = guard()
        if (stopped) return stopped as RemoteCommandResult<never>
        if (this.rowCommits.has(key) || this.rowDeletes.has(key)) return this.reject(unavailable())
        const generation = this.generation
        const result = await this.refresh()
        if (result.kind !== 'accepted') return result
        if (!this.isCurrent(generation) || epoch !== this.rowOwnerEpoch) return { kind: 'superseded' as const }
        const row = getSnapshot().current
        if (!row?.rowReference || !row.mutationPrecondition) return this.reject(unavailable())
        const draft = this.drafts.get(draftOwner)
        if (draft && unfinished(draft)) return this.reject(unavailable())
        const review = Object.freeze({ row }) as RowReview
        reviews.set(review, { generation, row, draftVersion: draft?.version })
        return { kind: 'accepted' as const, value: review }
      },
      save: (options?: { readonly reviewed: RowReview }) => write(false, options),
      remove: (options?: { readonly reviewed: RowReview }) => write(true, options),
    })
    return edit
  }
  private setDraftFields(rowKey: string, changes: Readonly<Record<string, RowFieldDraft>>): void {
    const definition = this.state.bootstrap?.definition
    const row = visibleLeaves(this.state).find(leaf => this.recordKey(leaf.row) === rowKey)?.row
    if (!this.options.getRecordKey || !definition?.permissions.update || !row?.permittedActions.update) throw unavailable()
    const key = ownerKey(this.state.identity, rowKey), previous = this.drafts.get(key)
    const fields = { ...previous?.fields }, policies = { ...previous?.policies }
    for (const [id, field] of Object.entries(changes)) {
      const column = definition.columns.find(column => column.id === id && column.editable)
      if (!column) throw unavailable()
      fields[id] = { ...field, parsed: field.parsed === undefined ? undefined : decodeScalar(field.parsed, column) }
      policies[id] = this.fieldPolicy(column)
    }
    this.drafts.set(key, immutable({ version: ++this.draftVersion, contextKey: contextKey(this.state.identity), fields, policies,
      values: fieldValues(fields), removedFields: previous?.removedFields ?? [], requiresReview: previous?.requiresReview ?? false,
      rowReference: previous ? previous.rowReference : row.rowReference,
      precondition: previous ? previous.precondition : row.mutationPrecondition }))
    this.publish({})
  }
  private commitDraft(rowKey: string): Promise<RowWriteResult> {
    if (this.rowDeletes.has(rowKey)) return Promise.resolve(this.reject(unavailable()))
    const pending = this.rowCommits.get(rowKey)
    if (pending) return pending
    const commit = this.commitRow(rowKey).finally(() => {
      if (this.rowCommits.get(rowKey) === commit) this.rowCommits.delete(rowKey)
    })
    this.rowCommits.set(rowKey, commit)
    return commit
  }
  private async commitRow(rowKey: string): Promise<RowWriteResult> {
    const generation = this.generation, identity = this.state.identity, key = ownerKey(identity, rowKey), draft = this.drafts.get(key)
    const row = visibleLeaves(this.state).find(leaf => this.recordKey(leaf.row) === rowKey)?.row
    const bootstrap = this.state.bootstrap
    if (!draft?.rowReference || !draft.precondition || !Object.keys(draft.values).length || unfinished(draft) || draft.requiresReview ||
        !row?.permittedActions.update || !bootstrap || !this.options.transport.patch)
      return { kind: 'rejected', problem: unavailable().problem }
    const cancellation = new AbortController()
    this.mutations.add(cancellation)
    try {
      await this.options.transport.patch(identity, { revision: bootstrap.revision, rowReference: draft.rowReference,
        precondition: draft.precondition, values: draft.values }, cancellation.signal, bootstrap.definition)
      if (!this.isCurrent(generation)) return { kind: 'superseded' }
      if (this.drafts.get(key)?.version === draft.version) this.drafts.delete(key)
      return await this.refreshConfirmedWrite(generation, identity)
    } catch (error) {
      if (!this.isCurrent(generation)) return { kind: 'superseded' }
      if (error instanceof RemoteTableError && error.problem.status === 403) return this.fail(error, generation)
      return error instanceof RemoteTableError ? { kind: 'rejected', problem: error.problem } : { kind: 'rejected' }
    } finally { this.mutations.delete(cancellation) }
  }
  private discardDraft(rowKey: string) { this.drafts.delete(ownerKey(this.state.identity, rowKey)); this.publish({}) }

  /** Explicit conflict review rebases retained edits to the currently accepted record, never during a pending write. */
  private rebaseDraft(rowKey: string): RemoteCommandResult {
    const key = ownerKey(this.state.identity, rowKey), draft = this.drafts.get(key)
    const row = visibleLeaves(this.state).find(leaf => this.recordKey(leaf.row) === rowKey)?.row
    if (this.rowCommits.has(rowKey) || this.rowDeletes.has(rowKey) || !draft || unfinished(draft) ||
        !row?.permittedActions.update || !row.rowReference || !row.mutationPrecondition)
      return this.reject(unavailable())
    this.drafts.set(key, immutable({ ...draft, version: ++this.draftVersion, requiresReview: false,
      rowReference: row.rowReference, precondition: row.mutationPrecondition }))
    this.publish({})
    return { kind: 'accepted', value: undefined }
  }

  private removeRow(rowKey: string, expected?: Pick<TableRow, 'rowReference' | 'mutationPrecondition'>): Promise<RowWriteResult> {
    const pending = this.rowDeletes.get(rowKey)
    if (pending) return pending
    const removal = this.deleteRow(rowKey, expected).finally(() => {
      if (this.rowDeletes.get(rowKey) === removal) this.rowDeletes.delete(rowKey)
    })
    this.rowDeletes.set(rowKey, removal)
    return removal
  }
  private async deleteRow(rowKey: string, expected?: Pick<TableRow, 'rowReference' | 'mutationPrecondition'>): Promise<RowWriteResult> {
    const generation = this.generation, identity = this.state.identity, bootstrap = this.state.bootstrap
    const row = visibleLeaves(this.state).find(leaf => this.recordKey(leaf.row) === rowKey)?.row
    const key = ownerKey(identity, rowKey), draft = this.drafts.get(key)
    const precondition = expected?.mutationPrecondition ?? draft?.precondition ?? row?.mutationPrecondition
    const rowReference = expected?.rowReference ?? draft?.rowReference ?? row?.rowReference
    if (this.rowCommits.has(rowKey) || !bootstrap?.definition.permissions.delete || !row?.permittedActions.delete ||
      !rowReference || !precondition || !this.options.transport.remove) return this.reject(unavailable())
    const cancellation = new AbortController()
    this.mutations.add(cancellation)
    try {
      await this.options.transport.remove(identity, { revision: bootstrap.revision, rowReference, precondition }, cancellation.signal)
      if (!this.isCurrent(generation)) return { kind: 'superseded' }
      this.drafts.delete(key)
      return await this.refreshConfirmedWrite(generation, identity)
    } catch (error) {
      if (!this.isCurrent(generation)) return { kind: 'superseded' }
      if (error instanceof RemoteTableError && error.problem.status === 403) return this.fail(error, generation)
      return this.reject(error)
    }
    finally { this.mutations.delete(cancellation) }
  }

  reconcileAfterWrite(identity: RemoteIdentity): Promise<RowWriteResult> {
    if (identity !== this.state.identity) return Promise.resolve({ kind: 'superseded' })
    return this.refreshConfirmedWrite(this.generation, identity)
  }

  private async refreshConfirmedWrite(generation: number, identity: RemoteIdentity): Promise<RowWriteResult> {
    let refreshFailed = false
    try {
      this.invalidatingWrite = true
      try { await this.options.client.invalidateQueries({ queryKey: this.keys.scope(identity), refetchType: 'none' }) }
      finally { this.invalidatingWrite = false }
      if (this.isCurrent(generation))
        await this.options.client.refetchQueries({ queryKey: [...this.keys.scope(identity), 'filter-values'], type: 'active' })
      if (this.isCurrent(generation)) refreshFailed = (await this.read(false, true)).kind !== 'accepted'
    } catch { refreshFailed = true }
    if (!this.isCurrent(generation)) return { kind: 'superseded' }
    return { kind: 'accepted', value: undefined, ...(refreshFailed ? { refreshFailed: true } : {}) }
  }
  /** Clears protected observations and cancels work; a mounted binding may activate it again. */
  disconnect() {
    const retiringIdentity = this.state.identity
    this.drafts.clear()
    this.stopListening?.()
    this.identityVersion = undefined
    this.publish({ phase: 'idle', bootstrap: undefined, binding: undefined, view: undefined, result: undefined, query: undefined, groups: Object.freeze({}), working: undefined, pageIndex: 0, error: undefined }, false)
    this.retire(true, retiringIdentity)
    this.publish({})
  }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.disconnect()
    this.listeners.clear()
    this.searchDrafts.clear()
  }
}
