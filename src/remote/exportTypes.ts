import type { QueryKey } from '@tanstack/react-query'
import type { ExportJobStatus, ExportRetrieval } from '../core/exportTypes.js'
import type { ExportArtifactDelivery } from './exportDeliveryTypes.js'
export type { ExportJobStatus, ExportRetrieval } from '../core/exportTypes.js'
export type { ExportArtifactDelivery } from './exportDeliveryTypes.js'

/** Source-owned job state; generation, workers and delivery remain host operations. */
export type AcceptedExportJob<TJob extends ExportJobStatus = ExportJobStatus> = {
  ownerKey: string
  status: TJob
  queryKey: QueryKey
}

export class ExportRequestError extends Error {
  readonly status: number
  readonly detail?: unknown
  constructor(status: number, message: string, detail?: unknown) {
    super(message); this.status = status; this.detail = detail
  }
}

export type AcceptedExportTransport<TJob extends ExportJobStatus, TArtifact> = {
  status: (jobId: string, signal: AbortSignal) => Promise<TJob>
  retrieve: (jobId: string, kind: 'file' | 'clipboard', signal: AbortSignal) => Promise<TArtifact>
  deliver: (artifact: TArtifact, kind: ExportRetrieval, delivery: ExportArtifactDelivery) => Promise<void>
}
