import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Button } from '../ui/button.js'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs.js'
import type { RemoteRowDetails, RowPanelTab } from '../remote/rowPanelState.js'
import type { RemoteRowEdit, RowWriteResult } from '../remote/rowEditTypes.js'
import type { TableRow } from '../contracts/index.js'
import { RowDetailsLayoutView, type RowDetailsFormat, type RowDetailsLayout } from './RowDetailsLayout.js'
import { RowPanelShell } from './RowPanelShell.js'
import { RemoteRowEditor, type RowFieldEditor } from './RemoteRowEditor.js'

/** Confirmed display values from a controller-issued read handle. */
export function RowPanel({ details, onClose, layout, formatValue, edit, onEdit, onBack, fieldEditors, onWrite,
  notes, detailControls, tab = 'details', onTab, deleteAction, editLabel = 'Edit row' }: {
  details: RemoteRowDetails; onClose: () => void; layout?: RowDetailsLayout; formatValue?: RowDetailsFormat
  edit?: RemoteRowEdit; onEdit?: (edit: RemoteRowEdit) => void; onBack?: () => void
  fieldEditors?: Readonly<Record<string, RowFieldEditor>>
  onWrite?: (action: 'save' | 'delete', refreshFailed: boolean) => void
  notes?: (row: TableRow, active: boolean) => ReactNode
  detailControls?: (row: TableRow, active: boolean) => ReactNode
  tab?: RowPanelTab; onTab?: (tab: RowPanelTab) => void
  deleteAction?: () => Promise<RowWriteResult>
  editLabel?: string
}) {
  const snapshot = useSyncExternalStore(details.subscribe, details.getSnapshot, details.getSnapshot)
  const [removal, setRemoval] = useState<{ apply: NonNullable<ReturnType<RemoteRowDetails['confirmDelete']>> } | undefined>(
    () => deleteAction ? { apply: deleteAction } : undefined)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string>()
  const closed = snapshot.phase === 'retired' || snapshot.phase === 'ineligible'
  useLayoutEffect(() => { if (closed) onClose() }, [closed, onClose])
  useLayoutEffect(() => { if (edit && snapshot.phase === 'eligible' && !snapshot.canEdit) onBack?.() }, [edit, onBack, snapshot])
  if (closed) return null
  const confirming = snapshot.phase === 'eligible' || snapshot.phase === 'refreshing'
  const showNotes = confirming && !!snapshot.current.rowReference && notes
  const eligible = snapshot.phase === 'eligible'
  const editRow = () => { const record = details.beginEdit(); if (record) onEdit?.(record) }
  const actions = !edit && (!showNotes || tab === 'details') && eligible && (snapshot.canEdit && onEdit || snapshot.canDelete) ? <>
    {snapshot.canEdit && onEdit && <Button type="button" onClick={editRow}>{snapshot.draftAvailable ? 'Resume editing' : editLabel}</Button>}
    {snapshot.draftAvailable && snapshot.canEdit && <Button type="button" variant="outline" onClick={() => details.beginEdit()?.discard()}>Discard changes</Button>}
    {snapshot.canDelete && !removal && <Button type="button" variant="destructive" onClick={() => {
      const apply = details.confirmDelete()
      if (apply) { setDeleteError(undefined); setRemoval({ apply }) }
    }}>Delete row</Button>}
  </> : undefined
  const detailContent = confirming && <>
        {snapshot.draftAvailable && <p role="status" className="pb-3 text-sm font-medium">Draft available</p>}
        <RowDetailsLayoutView definition={snapshot.definition} values={snapshot.current.values} layout={layout}
          formatValue={formatValue} available={eligible} />
        {detailControls?.(snapshot.current, eligible)}
        {removal && <section aria-label="Confirm row deletion" className="mt-4 space-y-3 rounded-md border p-3">
          <p>Delete this record?</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" disabled={!eligible || !snapshot.canDelete || deleting}
              onClick={async () => {
                setDeleting(true)
                const result = await removal.apply()
                setDeleting(false); setRemoval(undefined)
                if (result.kind === 'accepted') { onWrite?.('delete', !!result.refreshFailed); onClose() }
                else if (result.kind === 'rejected') setDeleteError(result.problem?.message ?? 'The row could not be deleted.')
              }}>Confirm delete</Button>
            <Button type="button" variant="outline" disabled={deleting} onClick={() => setRemoval(undefined)}>Cancel deletion</Button>
          </div>
        </section>}
        {deleteError && <p role="alert" className="mt-2 text-sm text-destructive">{deleteError}</p>}
  </>
  return <RowPanelShell title={edit ? editLabel : 'Row details'} onClose={onClose} busy={!eligible || deleting} actions={actions}>
    {!eligible && <p role="status">{confirming ? 'Refreshing record…' : 'Loading record…'}</p>}
    {confirming && <div inert={snapshot.phase === 'refreshing'}>
      {edit ? <RemoteRowEditor edit={edit} definition={snapshot.definition} fieldEditors={fieldEditors} active={eligible}
        presentation="panel" onClose={onBack ?? onClose} onCommit={result => onWrite?.('save', !!result.refreshFailed)} /> : showNotes ?
        <Tabs value={tab} onValueChange={value => onTab?.(value === 'notes' ? 'notes' : 'details')}>
          <TabsList aria-label="Record information"><TabsTrigger value="details">Details</TabsTrigger><TabsTrigger value="notes">Notes</TabsTrigger></TabsList>
          <TabsContent value="details" className="pt-3">{detailContent}</TabsContent>
          <TabsContent value="notes" className="pt-3">{showNotes(snapshot.current, eligible)}</TabsContent>
        </Tabs> : detailContent}
    </div>}
  </RowPanelShell>
}
