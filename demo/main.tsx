import { createRoot } from 'react-dom/client'
import { useDataTable, type DataColumnDef } from '../dist/index.js'
import { DataTable } from '../dist/shadcn/index.js'
import '../dist/styles.css'
import './site.css'

type Survey = { id: string; site: string; region: string; depth: number; samples: number }
const records: Survey[] = [
  { id: 'survey-01', site: 'Copper Bend', region: 'West Ridge', depth: 18, samples: 6 },
  { id: 'survey-02', site: 'Juniper Wash', region: 'Central Basin', depth: 25, samples: 8 },
  { id: 'survey-03', site: 'Glass Mesa', region: 'West Ridge', depth: 14, samples: 4 },
  { id: 'survey-04', site: 'Pine Narrows', region: 'East Canyon', depth: 31, samples: 9 },
  { id: 'survey-05', site: 'Sandstone Flat', region: 'Central Basin', depth: 22, samples: 7 },
  { id: 'survey-06', site: 'Silver Draw', region: 'East Canyon', depth: 12, samples: 3 },
  { id: 'survey-07', site: 'Canyon Step', region: 'East Canyon', depth: 9, samples: 5 },
  { id: 'survey-08', site: 'Salt Quay', region: 'Central Basin', depth: 34, samples: 11 },
]
const columns: DataColumnDef<Survey>[] = [
  { id: 'site', header: 'Survey site', accessorKey: 'site', size: 180 },
  { id: 'region', header: 'Region', accessorKey: 'region', size: 170 },
  { id: 'depth', header: 'Depth (m)', accessorKey: 'depth', size: 125 },
  { id: 'samples', header: 'Samples', accessorKey: 'samples', size: 120 },
]

function App() {
  const model = useDataTable({ records, columns, getRowId: row => row.id, initialState: { pagination: { pageIndex: 0, pageSize: 5 } } })
  return <main>
    <header><p>React Table Workbench</p><h1>Field survey log</h1>
      <p>Try sorting, resizing, and reordering columns with this fictional data set.</p></header>
    <section className="workspace" aria-label="Survey workbench">
      <div className="toolbar">
        <h2>Survey sites</h2>
        <details className="column-picker">
          <summary>Columns</summary>
          <div>{columns.map(column => <label key={column.id}>
            <input
              type="checkbox"
              checked={model.state.columnVisibility[column.id] !== false}
              onChange={event => model.commands.setColumnVisibility(column.id, event.target.checked)}
            /> {column.header}
          </label>)}</div>
        </details>
      </div>
      <DataTable model={model} label="Survey sites" renderRowDetails={row => <p>{row.site} has {row.samples} sample records from {row.region}.</p>} />
    </section>
  </main>
}
createRoot(document.getElementById('root')!).render(<App />)
