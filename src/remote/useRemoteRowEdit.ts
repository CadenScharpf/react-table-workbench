import { useMemo } from 'react'
import type { TableRow } from '../contracts/index.js'
import type { RemoteTableController } from './RemoteTableController.js'

/** Bind the original accepted record once; the edit facade follows its current eligible representation. */
export function useRemoteRowEdit(controller: RemoteTableController, openedRow: TableRow) {
  return useMemo(() => controller.beginRowEdit(openedRow), [controller, openedRow])
}
