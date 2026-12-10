import { useId, type ReactNode } from 'react'
import { Button } from '../ui/button.js'
import { Checkbox } from '../ui/checkbox.js'
import { Input } from '../ui/input.js'
import type { Count, ExportTemplate } from '../contracts/index.js'
import type { ExportJobStatus } from '../core/exportTypes.js'
import { ExportDefinitionEditor, type ExportDefinitionEditorProps } from './ExportDefinitionEditor.js'

export type ExportPanelSession = {
  draft: ExportTemplate; setDraft: ExportDefinitionEditorProps['onChange']
  draftKey?: string
  sourceId: string; sourceState: string; sourceNotice: string | null; sourceError: string | null
  email: boolean; setEmail: (value: boolean) => void; recipients: string; setRecipients: (value: string) => void
  canEdit: boolean; canReview: boolean; disabledSelected: boolean; markInteracted: () => void
  reportSave: { canCreate: boolean; isOpen: boolean; name: string; scope: 'personal' | 'shared'; error: string; notice: string; pending: boolean
    setOpen: (value: boolean) => void; setName: (value: string) => void; setScope: (value: 'personal' | 'shared') => void; submit: () => Promise<unknown> }
  reviewed: { notices: readonly string[]; eligibleRowCount: Count; rowScope: string; format: string } | null
  exportJob: { job: ExportJobStatus | null; jobFormat: string | null | undefined; busy: string | null; error: string | null; notice: string | null
    canRetryStatus: boolean; statusFetching: boolean; retryStatus: () => Promise<unknown>; copy: () => Promise<unknown>; download: () => Promise<unknown> }
  review: () => Promise<unknown>; execute: () => Promise<unknown>
}

/** Shared temporary-run, delivery, reusable-save and accepted-job controls. */
export function ExportSessionPanel({ session, definition, mode, onClose, sourceControls, canShare = false,
  selectionSupported = true, allowEmail = true, orientationSupported = true }: {
  session: ExportPanelSession; definition: ExportDefinitionEditorProps['definition']; mode: 'table' | 'report'; onClose: () => void
  sourceControls?: ReactNode; canShare?: boolean; selectionSupported?: boolean; allowEmail?: boolean; orientationSupported?: boolean
}) {
  const id = useId(), { draft, reportSave, exportJob, reviewed } = session
  return <div className="flex min-h-0 flex-1 flex-col">
    <div role="region" aria-label={mode === 'table' ? 'Export options' : 'Report options'}
      className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">
      {sourceControls}
      {mode === 'report' && !session.sourceId && <p role="status">Choose a saved export template to review and run.</p>}
      {session.sourceNotice && <p role="status" className="rounded-lg bg-muted/50 px-4 py-3 text-sm text-muted-foreground">{session.sourceNotice}</p>}
      {session.sourceState === 'loading' && <p role="status">Loading report definition…</p>}
      {session.sourceError && <p role="alert" className="text-sm text-destructive">{session.sourceError}</p>}
      <fieldset disabled={!session.canEdit} className="min-w-0 space-y-4 disabled:opacity-60"
        onChangeCapture={session.markInteracted} onClickCapture={session.markInteracted}>
        <legend className="mb-3 text-base font-semibold">{mode === 'table' ? 'Export options' : 'Run options'}</legend>
        <ExportDefinitionEditor key={session.draftKey ?? session.sourceId} draft={draft} onChange={session.setDraft} definition={definition} disabled={!session.canEdit}
          selectionSupported={selectionSupported} orientationSupported={orientationSupported} />
        {session.disabledSelected && <p role="status" className="text-sm text-destructive">{selectionSupported ?
          'Select eligible rows before exporting the selection.' : 'Selection is unavailable for this table. Choose another row scope.'}</p>}
        <section aria-label="Export delivery" className="space-y-3 rounded-lg border p-4">
          {allowEmail && <label className="flex items-center gap-2 text-sm font-medium" htmlFor={id + '-email'}>
            <Checkbox id={id + '-email'} checked={session.email} disabled={!session.canEdit || draft.format === 'clipboard'}
              onCheckedChange={checked => session.setEmail(checked === true)} />Email the file</label>}
          <p className="text-sm text-muted-foreground">{draft.format === 'clipboard' ? 'Copy the completed export to your clipboard.' :
            allowEmail ? 'Download the file when ready, or send it by email.' : 'Download the private file when ready.'}</p>
          {session.email && <div className="space-y-2"><label className="text-sm font-medium" htmlFor={id + '-recipients'}>Recipients</label>
            <Input id={id + '-recipients'} value={session.recipients} placeholder="name@example.com" onChange={event => session.setRecipients(event.target.value)} /></div>}
        </section>
      </fieldset>
      {reportSave.canCreate && <section aria-label="Save export choices" className="space-y-3 border-t pt-4">
        <Button variant="outline" className="h-auto min-h-10 whitespace-normal" disabled={!session.canEdit}
          onClick={() => reportSave.setOpen(!reportSave.isOpen)}>Save choices as export template</Button>
        {reportSave.isOpen && <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
          <label className="block space-y-2 text-sm font-medium">Export template name <Input value={reportSave.name} maxLength={200} onChange={event => reportSave.setName(event.target.value)} /></label>
          {canShare && <label className="block space-y-2 text-sm font-medium">Export template scope <select value={reportSave.scope}
            onChange={event => reportSave.setScope(event.target.value as 'personal' | 'shared')}><option value="personal">Personal</option><option value="shared">Shared</option></select></label>}
          <div className="flex flex-wrap gap-2"><Button disabled={reportSave.pending || !reportSave.name.trim() || !draft.columns.length}
            onClick={() => void reportSave.submit()}>Confirm export template save</Button>
            <Button variant="outline" onClick={() => reportSave.setOpen(false)}>Cancel export template save</Button></div>
          {reportSave.error && <p role="alert">{reportSave.error}</p>}
        </div>}
        {reportSave.notice && <p role="status">{reportSave.notice}</p>}
      </section>}
      {!!reviewed?.notices.length && <div className="space-y-2 rounded-lg border bg-muted/20 p-4 text-sm">{reviewed.notices.map(notice => <p key={notice}>{notice}</p>)}</div>}
      {exportJob.job && <div role="status" className="break-words rounded-lg border bg-muted/20 p-4 text-sm">
        Export {exportJob.job.jobId}: {exportJob.job.status}; email: {exportJob.job.deliveryStatus}.</div>}
    </div>
    <footer className="shrink-0 space-y-3 border-t bg-muted/20 px-5 py-4 sm:px-6">
      {exportJob.error && <p role="alert" className="text-sm text-destructive">{exportJob.error}</p>}
      {exportJob.notice && <p role="status" className="text-sm text-muted-foreground">{exportJob.notice}</p>}
      <p role="status" className="text-sm text-muted-foreground">{exportJob.job ? `Export ${exportJob.job.status} · Email: ${exportJob.job.deliveryStatus}` : reviewed ?
        `${reviewed.eligibleRowCount} eligible rows · ${reviewed.rowScope} · ${reviewed.format}` : 'Review the row count and export choices before starting.'}</p>
      <div className="flex flex-wrap items-center justify-end gap-2"><Button variant="outline" onClick={onClose}>Close export</Button>
        <Button variant={reviewed ? 'outline' : 'default'} disabled={!session.canReview || !!exportJob.busy} onClick={() => void session.review()}>Review export</Button>
        {reviewed && !exportJob.job && <Button disabled={!!exportJob.busy} onClick={() => { void session.execute().catch(() => {}) }}>Start reviewed export</Button>}
        {exportJob.canRetryStatus && <Button variant="outline" disabled={exportJob.statusFetching} onClick={() => void exportJob.retryStatus()}>Retry status</Button>}
        {exportJob.job?.status === 'completed' && exportJob.job.fileReady && <Button disabled={!!exportJob.busy}
          onClick={() => void (exportJob.jobFormat === 'clipboard' ? exportJob.copy() : exportJob.download())}>{exportJob.jobFormat === 'clipboard' ? 'Copy export' : 'Download export'}</Button>}
      </div>
    </footer>
  </div>
}
