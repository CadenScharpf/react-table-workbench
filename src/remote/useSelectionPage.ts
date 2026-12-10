import { useEffect, useLayoutEffect, useRef } from 'react'
import { hashKey, useQuery } from '@tanstack/react-query'
import type { RemoteSelectionController } from './RemoteSelectionController.js'
import { useRemoteSelection } from './useRemoteSelection.js'
import type { SelectionPage } from './selectionTypes.js'
import { RemoteTableError } from './types.js'

/** Original-page eligibility, bounded membership and anchors belong to each page binding. */
export function useSelectionPage<Q>(controller: RemoteSelectionController<Q>, input: Omit<SelectionPage<Q>, 'assertCurrent'> & { readonly active?: boolean }) {
  const selection = useRemoteSelection(controller)
  const active = input.active !== false && selection.enabled && selection.active !== false && selection.phase !== 'denied' && selection.phase !== 'suspended'
  const refs = input.rows.flatMap(row => row.rowReference ? [row.rowReference] : [])
  const refsSignature = hashKey([refs])
  useEffect(() => { if (active) controller.observePage(JSON.parse(refsSignature)[0] as string[]) }, [controller, refsSignature, active])
  const signature = hashKey([selection.identity, selection.snapshotRevision, input.query, input.rows])
  const lifetime = useRef({ signature, active, token: {} })
  const anchor = useRef<{ rowReference: string; signature: string } | undefined>(undefined)
  useLayoutEffect(() => {
    if (lifetime.current.signature !== signature || !active) anchor.current = undefined
    lifetime.current = { signature, active, token: {} }
    return () => { lifetime.current = { ...lifetime.current, active: false, token: {} } }
  }, [signature, active])
  const record = selection.record
  const busy = ['capturing', 'pruning', 'clearing'].includes(selection.phase)
  const membership = useQuery({
    queryKey: [...controller.membershipScope(), selection.identity.context, record?.handle, record?.revision, signature],
    enabled: Boolean(active && record && (controller.interactive || !busy) && refs.length), retry: false, staleTime: 5000,
    initialData: record && selection.committedMembership?.revision === record.revision && hashKey([selection.committedMembership.rowReferences]) === hashKey([refs])
      ? new Set(selection.committedMembership.selectedRowReferences) : undefined,
    queryFn: async ({ signal }) => new Set(await controller.readMembership(record!, [...new Set(refs)], signal)),
  }, controller.queryClient)
  const confirmed = !record ? new Set<string>() : membership.isError ? undefined : membership.data
  const selected = (ref: string | null | undefined): boolean => !!ref && active && (controller.interactive && Object.hasOwn(selection.requestedRows, ref)
    ? selection.requestedRows[ref]! : controller.interactive && selection.requestedAllFiltered || confirmed?.has(ref) === true)
  const disabled = !active || !!record && !confirmed || !controller.interactive && busy
  const count = refs.filter(selected).length
  const snapshot = (): SelectionPage<Q> => {
    const token = lifetime.current.token
    return controller.capturePage({ ...input, assertCurrent: () => {
      if (!lifetime.current.active || lifetime.current.signature !== signature || lifetime.current.token !== token)
        throw new RemoteTableError({ status: 409, code: 'staleEvidence', recovery: 'refresh', message: 'The page changed. Select the rows again.' })
    } })
  }
  const canSelectRow = (ref: string | null | undefined): ref is string => !disabled && !!ref && refs.includes(ref)
  const selectRow = async (ref: string) => {
    if (!canSelectRow(ref)) return
    const page = snapshot()
    if (controller.interactive) anchor.current = { rowReference: ref, signature }
    const result = await controller.selectRow(page, ref, true)
    if (result.kind === 'accepted') try { page.assertCurrent(); anchor.current = { rowReference: ref, signature } } catch { /* An old page cannot anchor a new one. */ }
    return result
  }
  const deselectRow = (ref: string) => canSelectRow(ref) ? controller.selectRow(snapshot(), ref, false) : Promise.resolve(undefined)
  const selectRangeTo = (ref: string) => {
    if (!canSelectRow(ref)) return Promise.resolve(undefined)
    const all = input.rows.map(row => row.rowReference)
    const start = anchor.current?.signature === signature ? all.indexOf(anchor.current.rowReference) : -1, end = all.indexOf(ref)
    if (start < 0 || end < 0) return selectRow(ref)
    const range = all.slice(Math.min(start, end), Math.max(start, end) + 1)
    if (range.length > 5000 || range.some(ref => !ref) || new Set(range).size !== range.length) return Promise.resolve(undefined)
    return controller.selectRange(snapshot(), range as string[])
  }
  const setPageSelected = (selected: boolean) => !disabled && refs.length ? controller.selectPage(snapshot(), selected) : Promise.resolve(undefined)
  return { checked: count === 0 ? false : count === refs.length ? true : 'indeterminate' as const,
    disabled, pageDisabled: disabled || !refs.length, selectedRowReferences: confirmed,
    error: active && membership.isError ? membership.error.message : undefined,
    isSelected: selected, canSelectRow, selectRow, deselectRow, selectRangeTo, setPageSelected,
    selectCurrentPage: () => setPageSelected(true), removeCurrentPage: () => setPageSelected(false) }
}
