import { useSyncExternalStore } from 'react'
import { Button } from '../ui/button.js'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog.js'
import type { RemoteBulkOperation } from '../remote/RemoteBulkOperation.js'
import { BulkPreparationRecovery } from './BulkRowEditor.js'

export function BulkDeleteDialog({ operation, canPrepare, onClose }: { operation: RemoteBulkOperation; canPrepare: boolean; onClose: () => void }) {
  const state = useSyncExternalStore(operation.subscribe, operation.getSnapshot, operation.getSnapshot)
  const prepared = state.preparation
  const reviewed = state.review
  const count = reviewed?.targetCount ?? prepared?.targetCount
  const confirming = prepared?.mode === 'single' || state.phase === 'reviewed'
  const showTargets = !!prepared && (state.phase === 'editing' || state.phase === 'reviewing' || state.phase === 'reviewed')
  const cancel = () => {
    if (state.phase === 'reviewed') void operation.reconcile('cancel')
    else if (!['submitting', 'uncertain', 'checking'].includes(state.phase)) operation.discard()
    onClose()
  }
  return <Dialog open onOpenChange={open => { if (!open) cancel() }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto" onCloseAutoFocus={event => event.preventDefault()}>
      <DialogHeader>
        <DialogTitle>{count === 1 ? 'Delete selected record' : count ? `Delete ${count} selected records` : 'Delete selected'}</DialogTitle>
        <DialogDescription>Review the records before confirming deletion.</DialogDescription>
      </DialogHeader>
      <BulkPreparationRecovery operation={operation} state={state} canPrepare={canPrepare} />
      {showTargets && <>
        {state.message && <p role="alert">{state.message}</p>}
        <ul aria-label="Records to delete" className="max-h-[40dvh] list-disc space-y-1 overflow-auto pl-5">
          {(reviewed?.targets ?? prepared.targets).map(target => <li key={target.rowRef}>{target.label}</li>)}
        </ul>
      </>}
      <DialogFooter>
        <Button variant="outline" onClick={cancel}>{state.phase === 'uncertain' ? 'Close' : 'Cancel'}</Button>
        {showTargets && <Button variant="destructive" disabled={state.phase === 'reviewing'} onClick={() => {
          if (prepared.mode === 'single') void operation.commitSingle(true)
          else if (reviewed) void operation.apply()
          else void operation.review()
        }}>{confirming ? (count === 1 ? 'Confirm delete' : `Confirm delete ${count} records`) : 'Review deletion'}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
