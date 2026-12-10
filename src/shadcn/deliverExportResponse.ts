import type { ExportRetrieval } from '../core/exportTypes.js'
import type { ExportArtifactDelivery } from '../remote/exportDeliveryTypes.js'

/** Mechanical browser delivery only. Authorization and artifact retrieval belong to the source. */
export async function deliverExportResponse(response: Response, kind: ExportRetrieval,
  { signal, fileName, isCurrent }: ExportArtifactDelivery): Promise<void> {
  const current = () => !signal.aborted && isCurrent()
  if (kind === 'copy') {
    const text = await response.text()
    if (current()) await navigator.clipboard.writeText(text)
    return
  }
  const blob = await response.blob()
  if (!current()) return
  const url = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = url; link.download = fileName; link.click()
  } finally { URL.revokeObjectURL(url) }
}
