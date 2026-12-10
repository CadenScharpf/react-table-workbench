import type { QueryResult, TableGroup, TableRow } from '../contracts/index.js'
import type { RemoteSnapshot } from './types.js'

export function visibleGroups(snapshot: Pick<RemoteSnapshot, 'result' | 'groups'>): readonly TableGroup[] {
  const groups: TableGroup[] = []
  const visit = (result: QueryResult | undefined) => {
    if (result?.kind !== 'groups') return
    for (const group of result.groups) {
      groups.push(group)
      const page = snapshot.groups[group.key]
      if (page?.expanded) visit(page.result)
    }
  }
  visit(snapshot.result)
  return groups
}

/** Leaves stay original records. Their model IDs are scoped to their accepted page. */
export function visibleLeaves(snapshot: Pick<RemoteSnapshot, 'result' | 'groups'>): readonly { row: TableRow; id: string; groupKey?: string }[] {
  const leaves: { row: TableRow; id: string; groupKey?: string }[] = []
  const visit = (result: QueryResult | undefined, scope?: string) => {
    if (result?.kind === 'rows') {
      for (const row of result.rows) leaves.push({ row, groupKey: scope, id: scope === undefined ? row.renderId : JSON.stringify([scope, row.renderId]) })
    } else if (result?.kind === 'groups') {
      for (const group of result.groups) {
        const page = snapshot.groups[group.key]
        if (page?.expanded) visit(page.result, group.key)
      }
    }
  }
  visit(snapshot.result)
  return leaves
}
