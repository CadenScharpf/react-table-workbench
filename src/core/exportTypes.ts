/** Pure document/presentation vocabulary, available without the optional Query peer. */
export type ExportTemplateChoice = { id: string; name: string; scope: 'personal' | 'shared' }
export type ExportJobStatus = {
  jobId: string
  status: string
  deliveryStatus: string
  fileReady: boolean
  fileName?: string | null
}
export type ExportRetrieval = 'download' | 'copy'
