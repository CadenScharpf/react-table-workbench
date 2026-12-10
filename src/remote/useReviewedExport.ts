import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useMutation, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { ExportRequestError, type AcceptedExportTransport, type ExportJobStatus } from './exportTypes.js'
import { useAcceptedExportJob } from './useAcceptedExportJob.js'

export type ExportReview = { reviewToken: string; format: string }
export type ReviewedExportTransport<TRequest, TReview extends ExportReview, TJob extends ExportJobStatus, TArtifact> =
  AcceptedExportTransport<TJob, TArtifact> & {
    review: (request: TRequest, signal: AbortSignal) => Promise<TReview>
    execute: (request: { reviewToken: string; idempotencyKey: string; recipients: string | null }, review: TReview) => Promise<TJob>
  }

/** Owns reviewed submission, independently retained acceptance and one idempotency key per submission. */
export function useReviewedExport<TRequest, TReview extends ExportReview, TJob extends ExportJobStatus, TArtifact>({
  client, transport, ownerKey, reviewIdentity, selectionSupported = true, requiresSelection, jobKey, onAccessLost,
  jobError, createIdempotencyKey = () => crypto.randomUUID(),
}: {
  client: QueryClient
  transport: ReviewedExportTransport<TRequest, TReview, TJob, TArtifact>
  ownerKey: string
  reviewIdentity: string
  selectionSupported?: boolean
  requiresSelection?: (request: TRequest) => boolean
  jobKey: (jobId: string) => QueryKey
  onAccessLost?: (error: ExportRequestError) => void
  jobError?: (job: TJob) => string | null
  createIdempotencyKey?: () => string
}) {
  const [preview, setPreview] = useState<TReview | null>(null)
  const [jobReference, setJobReference] = useState<{ owner: string; status: TJob; format: string } | null>(null)
  const [busy, setBusy] = useState<'review' | 'execute' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const generation = useRef(0), previewGeneration = useRef<number | null>(null)
  const active = useRef<string | null>(ownerKey), identity = useRef(reviewIdentity)
  const reviewController = useRef<AbortController | null>(null)
  const submission = useRef<{ generation: number; recipients: string | null; key: string;
    pending?: Promise<TJob>; result?: TJob } | null>(null)
  const [previous, setPrevious] = useState({ ownerKey, reviewIdentity, selectionSupported })
  if (previous.ownerKey !== ownerKey || previous.reviewIdentity !== reviewIdentity || previous.selectionSupported !== selectionSupported) {
    setPrevious({ ownerKey, reviewIdentity, selectionSupported }); setPreview(null); setError(null)
    if (previous.ownerKey !== ownerKey) setJobReference(null)
    if (previous.ownerKey !== ownerKey || previous.selectionSupported !== selectionSupported || busy === 'review') setBusy(null)
  }
  useLayoutEffect(() => {
    active.current = ownerKey
    return () => { active.current = null; generation.current++; previewGeneration.current = null; reviewController.current?.abort() }
  }, [ownerKey, selectionSupported])
  useLayoutEffect(() => {
    identity.current = reviewIdentity
    return () => { previewGeneration.current = null; reviewController.current?.abort() }
  }, [reviewIdentity])
  const accessLost = useCallback((cause: unknown) => {
    if (!(cause instanceof ExportRequestError) || ![401, 403].includes(cause.status)) return false
    generation.current++; previewGeneration.current = null; reviewController.current?.abort()
    setPreview(null); setJobReference(null); setBusy(null); setError('Table access is no longer available.')
    onAccessLost?.(cause)
    return true
  }, [onAccessLost])
  const accepted = jobReference?.owner === ownerKey ? jobReference : null
  const tracking = useAcceptedExportJob({ client, transport, ownerKey,
    accepted: accepted ? { ownerKey, status: accepted.status, queryKey: jobKey(accepted.status.jobId) } : null,
    onAccessLost: accessLost,
  })
  const { mutateAsync: requestReview } = useMutation({ retry: false,
    mutationFn: ({ request, signal }: { request: TRequest; signal: AbortSignal }) => transport.review(request, signal),
  }, client)
  const { mutateAsync: requestExecution } = useMutation({ retry: false,
    mutationFn: ({ request, review }: { request: Parameters<typeof transport.execute>[0]; review: TReview }) => transport.execute(request, review) }, client)
  const review = useCallback(async (request: TRequest) => {
    if (active.current !== ownerKey || identity.current !== reviewIdentity) return
    if (!selectionSupported && requiresSelection?.(request)) throw new Error('Selection is unavailable for this table.')
    const current = ++generation.current
    reviewController.current?.abort()
    const controller = new AbortController()
    reviewController.current = controller; submission.current = null
    setBusy('review'); setError(null); setPreview(null); setJobReference(null)
    const isCurrent = () => active.current === ownerKey && !controller.signal.aborted && current === generation.current
    try {
      const result = await requestReview({ request, signal: controller.signal })
      if (isCurrent()) { previewGeneration.current = current; setPreview(result) }
      return result
    } catch (cause) {
      if (isCurrent() && !accessLost(cause)) setError(cause instanceof Error ? cause.message : 'The export review failed.')
      throw cause
    } finally { if (isCurrent()) setBusy(null) }
  }, [ownerKey, reviewIdentity, selectionSupported, requiresSelection, requestReview, accessLost])
  const execute = useCallback(async (recipients: string | null) => {
    if (!preview || active.current !== ownerKey || identity.current !== reviewIdentity || previewGeneration.current !== generation.current)
      throw new Error('Review the export before starting it.')
    const current = generation.current
    let operation = submission.current
    if (operation?.generation === current && operation.recipients !== recipients)
      throw new Error('Review the export again after changing delivery.')
    if (!operation || operation.generation !== current) {
      operation = { generation: current, recipients, key: createIdempotencyKey() }
      submission.current = operation
    }
    if (operation.result) return operation.result
    if (operation.pending) return operation.pending
    setBusy('execute'); setError(null)
    const isCurrent = () => active.current === ownerKey && current === generation.current
    const captured = operation
    const pending = requestExecution({ request: { reviewToken: preview.reviewToken, idempotencyKey: captured.key, recipients }, review: preview })
      .then(result => {
        captured.result = result
        if (isCurrent()) setJobReference({ owner: ownerKey, status: result, format: preview.format })
        return result
      }).catch((cause: unknown) => {
        if (isCurrent() && !accessLost(cause)) setError(cause instanceof Error ? cause.message : 'The export could not be queued.')
        throw cause
      }).finally(() => { captured.pending = undefined; if (isCurrent()) setBusy(null) })
    captured.pending = pending
    return pending
  }, [preview, ownerKey, reviewIdentity, createIdempotencyKey, requestExecution, accessLost])
  const job = tracking.job
  return { preview, job, jobFormat: job ? accepted?.format : null, busy: busy ?? tracking.retrieving,
    error: error ?? tracking.statusError?.message ?? tracking.retrievalError?.message ?? (job ? jobError?.(job) : null) ?? null,
    notice: tracking.notice, review, execute, download: tracking.download, copy: tracking.copy,
    canRetryStatus: !!tracking.statusError, statusFetching: tracking.statusFetching, retryStatus: tracking.retryStatus }
}
