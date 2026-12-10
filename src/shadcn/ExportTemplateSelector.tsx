import { Button } from '../ui/button.js'
import type { ExportTemplateChoice } from '../core/exportTypes.js'

export function ExportTemplateSelector({ items, pending, error, selectedId, onSelect, onEdit,
  personalDefaultId, sharedDefaultId, effectiveId }: {
  items: readonly ExportTemplateChoice[]; pending: boolean; error: boolean
  selectedId: string; onSelect: (id: string) => void; onEdit?: (id: string) => void
  personalDefaultId: string | null; sharedDefaultId: string | null; effectiveId: string | null
}) {
  return <section aria-label="Export templates" className="space-y-3 rounded-lg border bg-muted/20 p-4">
    <div><h2 className="text-base font-semibold">Export templates</h2>
      <p className="mt-1 text-sm text-muted-foreground">Choose an export template, then review its settings before running it.</p></div>
    {pending && <p role="status">Loading export templates…</p>}{error && <p role="alert">Could not load export templates.</p>}
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <select aria-label="Export templates" value={selectedId} disabled={pending || error}
        className="h-10 w-full min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
        onChange={event => onSelect(event.target.value)}><option value="">Choose an export template</option>
        {(['personal', 'shared'] as const).map(scope => <optgroup key={scope} label={scope === 'personal' ? 'Personal export templates' : 'Shared export templates'}>
          {items.filter(item => item.scope === scope).map(item => <option key={item.id} value={item.id}>
            {item.name}{item.id === (scope === 'personal' ? personalDefaultId : sharedDefaultId) ? ' (Default)' : ''}</option>)}
        </optgroup>)}
      </select>
      {onEdit && <Button variant="outline" className="shrink-0" disabled={!selectedId} onClick={() => onEdit(selectedId)}>Edit export template</Button>}
    </div>
    {!pending && !error && !items.length && <p className="text-sm text-muted-foreground">No saved export templates yet. Create one from the current table below.</p>}
    <p className="text-sm text-muted-foreground">Default export template: {items.find(item => item.id === effectiveId)?.name ?? 'None'}</p>
  </section>
}
