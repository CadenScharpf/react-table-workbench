import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { hashKey, useQuery, type QueryClient } from '@tanstack/react-query'
import { ExportRequestError, type AcceptedExportJob, type AcceptedExportTransport, type ExportJobStatus } from './exportTypes.js'

type RetrievalState = { lifetime: string; retrieving: 'download' | 'copy' | null;
  error: Error | null; notice: string | null; denied: boolean }

const pending = (job: ExportJobStatus) => job.status === 'queued' || job.status === 'running' ||
  job.deliveryStatus === 'queued' || job.deliveryStatus === 'sending'

/** Tracks one accepted job independently of draft changes. Query owns status; retrieval has a cancellable session lifetime. */
export function useAcceptedExportJob<TJob extends ExportJobStatus, TArtifact>({ client, transport, ownerKey, accepted: submitted, onAccessLost }: {
  client: QueryClient; transport: AcceptedExportTransport<TJob, TArtifact>
  ownerKey: string; accepted: AcceptedExportJob<TJob> | null; onAccessLost?: (error: ExportRequestError) => void
}) {
  const accepted = submitted?.ownerKey === ownerKey ? submitted : null
  const queryKey = accepted?.queryKey ?? ['table-workbench', 'export', 'inactive', ownerKey]
  const lifetime = JSON.stringify([ownerKey, accepted?.status.jobId, hashKey(queryKey)])
  const empty: RetrievalState = { lifetime, retrieving: null, error: null, notice: null, denied: false }
  const [state, setState] = useState(empty)
  const current = state.lifetime === lifetime ? state : empty
  if (state.lifetime !== lifetime) setState(empty)
  const active = useRef<string | null>(lifetime)
  const retrieval = useRef<AbortController | null>(null)
  useLayoutEffect(() => {
    active.current = lifetime
    return () => { active.current = null; retrieval.current?.abort() }
  }, [lifetime])
  const accessLost = useCallback((error: unknown) => {
    if (active.current !== lifetime || !(error instanceof ExportRequestError) || ![401, 403].includes(error.status)) return false
    active.current = null
    retrieval.current?.abort()
    setState({ lifetime, retrieving: null, error: null, notice: null, denied: true })
    client.removeQueries({ queryKey, exact: true })
    onAccessLost?.(error)
    return true
  }, [client, lifetime, onAccessLost, queryKey])
  const status = useQuery<TJob, Error>({ staleTime: 0, gcTime: 0, retry: false, queryKey,
    initialData: current.denied ? undefined : accepted?.status,
    enabled: query => !!accepted && !current.denied && (!query.state.data || pending(query.state.data)),
    queryFn: async ({ signal }) => {
      try { return await transport.status(accepted!.status.jobId, signal) }
      catch (cause) { if (!signal.aborted) accessLost(cause); throw cause }
    },
    refetchInterval: query => query.state.status !== 'error' && query.state.data && pending(query.state.data) ? 1000 : false,
    // Errors pause every automatic trigger. A successful explicit retry resumes pending polling.
    refetchOnMount: query => query.state.status !== 'error' && !!query.state.data && pending(query.state.data),
    refetchOnReconnect: query => query.state.status !== 'error' && !!query.state.data && pending(query.state.data),
    refetchOnWindowFocus: false,
  }, client)
  const job = accepted && !current.denied ? status.data ?? accepted.status : null
  const retryStatus = async () => {
    if (active.current === lifetime && accepted && !current.denied && status.isError && !status.isFetching)
      await status.refetch()
  }
  const retrieve = async (kind: 'download' | 'copy', filename?: string) => {
    if (active.current !== lifetime || !accepted || current.denied || !job || job.status !== 'completed' || !job.fileReady) return
    retrieval.current?.abort()
    const controller = new AbortController()
    retrieval.current = controller
    const stillCurrent = () => active.current === lifetime && !controller.signal.aborted
    setState({ lifetime, retrieving: kind, error: null, notice: null, denied: false })
    try {
      const artifact = await transport.retrieve(job.jobId, kind === 'copy' ? 'clipboard' : 'file', controller.signal)
      if (!stillCurrent()) return
      await transport.deliver(artifact, kind, { signal: controller.signal,
        fileName: filename ?? job.fileName ?? 'table-export', isCurrent: stillCurrent })
      if (stillCurrent()) setState({ lifetime, retrieving: null, error: null,
        notice: kind === 'copy' ? 'Export copied to clipboard.' : 'Export downloaded.', denied: false })
    } catch (cause) {
      if (stillCurrent() && !accessLost(cause)) setState({ lifetime, retrieving: null, notice: null, denied: false,
        error: cause instanceof Error ? cause : new Error('The export file is unavailable.') })
    } finally {
      if (stillCurrent()) setState(value => value.lifetime === lifetime ? { ...value, retrieving: null } : value)
    }
  }
  return { job, statusError: accepted && !current.denied ? status.error : null, statusFetching: status.isFetching,
    retrieving: current.retrieving, retrievalError: current.error, notice: current.notice,
    retryStatus, download: (filename?: string) => retrieve('download', filename), copy: () => retrieve('copy') }
}
