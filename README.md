# React Table Workbench

A React toolkit for local and remote tables. The core uses TanStack Table to coordinate sorting, pagination, column widths, visibility, order, and pinning. The optional renderer adds table controls, row panels, and editors. Its accessible primitives use Radix UI.

## Connect a remote table

Build the package with `pnpm build`. With React Query installed, mount the component under your application's `QueryClientProvider`.

```tsx
import { RemoteTableWorkbench } from '@cadenscharpf/react-table-workbench/shadcn'
import '@cadenscharpf/react-table-workbench/styles.css'

export function Customers() {
  return <RemoteTableWorkbench source="/api/customers"
    identity={{ principal: 'anonymous', table: 'customers', context: {} }} />
}
```

The URL supplies GET `bootstrap` and POST `query`. The component loads the authorized schema, binds the renderer and disconnects on unmount. Identity scopes the client cache. Resolve authorization separately on the server.

To customize transport, memoize `createHttpTableTransport(baseUrl, fetcher)` from the remote entry and spread its methods into a stable source with your own `patch`, `remove` or `filterValues`. Supply `workingState` for persistence and `getRecordKey` for stable edit identity. Keep connection options stable until you intend to change connections. The host can customize `formatCell`, `renderToolbar`, `renderActions`, `selection`, `onOpenRowDetails` and `renderPanel`. The toolbar receives the controller, snapshot and model together, followed by the default controls.

## Run the demo

Use Node.js 24 and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

The demo uses fictional survey records held in memory. It shows local sorting, paging, resizing, column settings, and row details.

## Package entry points

| Entry | Use |
| --- | --- |
| `@cadenscharpf/react-table-workbench` | Headless local table model and contract types |
| `@cadenscharpf/react-table-workbench/contracts` | Runtime validation without React |
| `@cadenscharpf/react-table-workbench/remote` | Remote models and workflows backed by a host-supplied source and TanStack Query |
| `@cadenscharpf/react-table-workbench/shadcn` | Optional React renderer, controls, and editors |
| `@cadenscharpf/react-table-workbench/styles.css` | Renderer styles |

```tsx
import { useDataTable, type DataColumnDef } from '@cadenscharpf/react-table-workbench'
import { DataTable } from '@cadenscharpf/react-table-workbench/shadcn'
import '@cadenscharpf/react-table-workbench/styles.css'

type Survey = { id: string; site: string }
const columns: DataColumnDef<Survey>[] = [{ id: 'site', header: 'Site', accessorKey: 'site' }]

export function SurveyTable({ records }: { records: Survey[] }) {
  const model = useDataTable({ records, columns, getRowId: record => record.id })
  return <DataTable model={model} label="Survey results" />
}
```

Build with `pnpm build` or run the package smoke tests with `pnpm test`. The package can be packed locally with `pnpm pack`.

For a portable server runtime, see [Table Workbench for ASP.NET Core](https://github.com/CadenScharpf/table-workbench-aspnetcore). Hosts provide transport, identity, storage, and data access.
