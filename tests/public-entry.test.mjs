import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { useDataTable } from '@cadenscharpf/react-table-workbench'
import { decodeCount } from '@cadenscharpf/react-table-workbench/contracts'
import { RemoteTableController } from '@cadenscharpf/react-table-workbench/remote'
import { DataTable } from '@cadenscharpf/react-table-workbench/shadcn'

test('portable contracts preserve counts beyond the JavaScript safe integer range', () => {
  assert.equal(decodeCount('9007199254740993'), '9007199254740993')
  assert.throws(() => decodeCount('001'))
  assert.equal(typeof RemoteTableController, 'function')
})

test('data table renderer consumes the local model during server rendering', () => {
  const records = [{ id: 'one', site: 'Glass Mesa' }]
  const columns = [{ id: 'site', header: 'Site', accessorKey: 'site' }]
  function Table() {
    const model = useDataTable({ records, columns, getRowId: record => record.id })
    return createElement(DataTable, { model, label: 'Synthetic surveys' })
  }
  const rendered = renderToStaticMarkup(createElement(Table))
  assert.match(rendered, /<table[^>]*aria-label="Synthetic surveys"/)
  assert.match(rendered, /Glass Mesa/)
  assert.match(rendered, /Sort by Site/)
})
