import { useLayoutEffect, useRef, useState } from 'react'
import { useQuery, type QueryClient, type QueryKey } from '@tanstack/react-query'
import type { Count, ExportTemplate, TableQuery } from '../contracts/index.js'
import type { ExportTemplateChoice } from '../core/exportTypes.js'
export type { ExportTemplateChoice } from '../core/exportTypes.js'

export type ExportTemplateSources = {
  items: readonly ExportTemplateChoice[]
  listPending: boolean
  listError: boolean
  defaultsReady: boolean
  effectiveId: string | null
  personalDefaultId: string | null
  sharedDefaultId: string | null
  key: (id: string) => QueryKey
  load: (id: string, signal: AbortSignal) => Promise<{ definition: ExportTemplate; notices: readonly string[] }>
  create?: (request: { name: string; scope: 'personal' | 'shared'; definition: ExportTemplate }) => Promise<unknown>
}
export type ExportSessionReview<TQuery = TableQuery> = {
  template: ExportTemplate
  query: TQuery
  pageEvidence: string | null
  selection: { handle: string; revision: string } | null
  emailRequested: boolean
}

/** One temporary document per invocation/tab. Stores and execution are explicit source ports. */
export function useExportSession<TQuery = TableQuery>({ client, ownerKey, mode, initialTemplate, sources,
  query, pageEvidence, pageIdentity, selection, selectionSupported = true, contextKey = '', canShare = false, preparePageEvidence,
}: {
  client: QueryClient; ownerKey: string; mode: 'table' | 'report'; initialTemplate: ExportTemplate
  sources: ExportTemplateSources; query: TQuery; pageEvidence: string | null
  pageIdentity?: string
  selection: { handle: string; revision: string; count: Count } | null
  selectionSupported?: boolean; contextKey?: string; canShare?: boolean
  preparePageEvidence?: (query: TQuery, signal: AbortSignal) => Promise<string | null>
}) {
  const scope = JSON.stringify([ownerKey, mode])
  const [draft, updateDraft] = useState(initialTemplate)
  const [choice, setChoice] = useState({ id: mode === 'table' ? 'current' : '', revision: 0 })
  const [defaultResolved, setDefaultResolved] = useState(mode === 'table')
  const emptyForm = { name: '', scope: 'personal' as 'personal' | 'shared', email: false, recipients: '',
    isOpen: false, error: '', notice: '', pending: false }
  const [form, setForm] = useState(emptyForm)
  const [lastScope, setLastScope] = useState(scope)
  if (scope !== lastScope) {
    setLastScope(scope); setChoice({ id: mode === 'table' ? 'current' : '', revision: 0 })
    setDefaultResolved(mode === 'table'); updateDraft(initialTemplate); setForm(emptyForm)
  }
  if (!defaultResolved && sources.defaultsReady && !sources.listPending) {
    setDefaultResolved(true)
    if (sources.effectiveId && sources.items.some(item => item.id === sources.effectiveId))
      setChoice({ id: sources.effectiveId, revision: 0 })
  }
  const sourceId = choice.id, savedSource = !!sourceId && sourceId !== 'current'
  const sourceIdentity = JSON.stringify([scope, choice])
  const [appliedSource, setAppliedSource] = useState<string | null>(null)
  const source = useQuery({ staleTime: 0, gcTime: 5 * 60_000, retry: false,
    refetchOnMount: 'always', refetchOnWindowFocus: true, refetchOnReconnect: true,
    queryKey: sources.key(sourceId), enabled: savedSource && appliedSource !== sourceIdentity,
    queryFn: ({ signal }) => sources.load(sourceId, signal),
  }, client)
  const needsSource = savedSource && appliedSource !== sourceIdentity
  const sourceState = needsSource ? source.isError ? 'error' : source.isPending || source.isFetching ? 'loading' : 'ready' : 'ready'
  const [sourceNotice, setSourceNotice] = useState<string | null>(null)
  if (appliedSource !== sourceIdentity) {
    if (!savedSource) {
      setAppliedSource(sourceIdentity); updateDraft(initialTemplate)
      setSourceNotice(sourceId === 'current' ? 'This draft is a one-time snapshot of the current view.' : null)
    } else if (source.data && !source.isError && !source.isFetching) {
      setAppliedSource(sourceIdentity); updateDraft(source.data.definition)
      setSourceNotice(source.data.notices.length ? 'Current policy adjusted this report: ' + source.data.notices.join(', ') :
        'Temporary changes here do not update the saved report.')
    }
  }
  const canEdit = sourceState === 'ready' && (mode === 'table' || !!sourceId)
  const email = form.email && draft.format !== 'clipboard', recipients = form.recipients
  const identity = JSON.stringify([scope, choice, sourceState, draft, query, pageIdentity ?? pageEvidence, selection,
    email, recipients, contextKey, selectionSupported])
  const current = useRef<string | null>(identity), activeScope = useRef<string | null>(scope)
  const preparation = useRef<AbortController | null>(null), writing = useRef(false)
  const [reviewError, setReviewError] = useState<{ identity: string; message: string } | null>(null)
  useLayoutEffect(() => {
    current.current = identity
    return () => { current.current = null; preparation.current?.abort() }
  }, [identity])
  useLayoutEffect(() => {
    activeScope.current = scope; writing.current = false
    return () => { activeScope.current = null }
  }, [scope])
  useLayoutEffect(() => {
    if (draft.format === 'clipboard' && form.email) setForm(current => ({ ...current, email: false }))
  }, [draft.format, form.email])
  const disabledSelected = draft.rowScope === 'selected' && (!selectionSupported || !selection || selection.count === '0')
  const canReview = canEdit && !disabledSelected && draft.columns.length > 0 && (!email || !!recipients.trim())
  const markInteracted = () => setDefaultResolved(true)
  const setDraft = (change: ExportTemplate | ((current: ExportTemplate) => ExportTemplate)) => { markInteracted(); updateDraft(change) }
  const chooseSource = async (id: string) => {
    markInteracted(); setReviewError(null); setChoice(current => ({ id, revision: current.revision + 1 }))
    if (id && id !== 'current') await client.invalidateQueries({ queryKey: sources.key(id), exact: true })
  }
  const review = async (submit: (request: ExportSessionReview<TQuery>) => Promise<unknown>) => {
    markInteracted()
    if (!canReview || current.current !== identity) return
    setReviewError(null); preparation.current?.abort()
    const controller = new AbortController(); preparation.current = controller
    try {
      let evidence = pageEvidence
      if (draft.rowScope === 'visible' && !evidence) {
        if (!preparePageEvidence) throw new Error('Visible-page export is unavailable. Choose another row scope.')
        evidence = await preparePageEvidence(query, controller.signal)
        if (!evidence) throw new Error('The page could not be verified. Refresh and review the export again.')
      }
      if (controller.signal.aborted || current.current !== identity) return
      await submit({ template: draft, query, pageEvidence: draft.rowScope === 'visible' ? evidence : null,
        selection: draft.rowScope === 'selected' && selection ? { handle: selection.handle, revision: selection.revision } : null,
        emailRequested: email })
    } catch (cause) {
      if (!controller.signal.aborted && current.current === identity)
        setReviewError({ identity, message: cause instanceof Error ? cause.message : 'The export review failed.' })
    }
  }
  const execute = async (submit: (recipients: string | null) => Promise<unknown>) => {
    if (canReview && current.current === identity) return submit(email ? recipients.trim() : null)
  }
  const save = async () => {
    if (writing.current || !canEdit || !form.name.trim() || !draft.columns.length || !sources.create ||
      form.scope === 'shared' && !canShare || activeScope.current !== scope) return
    writing.current = true; setForm(current => ({ ...current, pending: true, error: '' }))
    try {
      await sources.create({ name: form.name.trim(), scope: form.scope, definition: draft })
      if (activeScope.current === scope) setForm(current => ({ ...current, name: '', isOpen: false,
        notice: 'Saved report template ' + form.name.trim() + '.' }))
    } catch {
      if (activeScope.current === scope) setForm(current => ({ ...current, error: 'The report could not be saved. Your draft remains here.' }))
    } finally { if (activeScope.current === scope) { writing.current = false; setForm(current => ({ ...current, pending: false })) } }
  }
  return { identity, draftKey: sourceIdentity, draft, setDraft, email, recipients,
    setEmail: (value: boolean) => { markInteracted(); setForm(current => ({ ...current, email: value })) },
    setRecipients: (value: string) => { markInteracted(); setForm(current => ({ ...current, recipients: value })) },
    sourceId, sourceState, sourceNotice: appliedSource === sourceIdentity ? sourceNotice : null,
    sourceError: sourceState === 'error' ? 'The report could not be loaded. Choose another report or use the Export table tab.' :
      reviewError?.identity === identity ? reviewError.message : null,
    chooseSource, markInteracted, canEdit, canReview, disabledSelected, review, execute,
    reportSave: { ...form, canCreate: !!sources.create,
      setOpen: (isOpen: boolean) => { markInteracted(); setForm(current => ({ ...current, isOpen, error: '' })) },
      setName: (name: string) => setForm(current => ({ ...current, name })),
      setScope: (scope: 'personal' | 'shared') => setForm(current => ({ ...current, scope })), submit: save },
  }
}
