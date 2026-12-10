import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { hashKey } from '@tanstack/react-query'
import type { RemoteSelectionController } from './RemoteSelectionController.js'
import type { SelectionInput, SelectionSnapshot } from './selectionTypes.js'

/** The owning hook activates an input; page-only subscribers never own cleanup. */
export function useRemoteSelection<Q>(controller: RemoteSelectionController<Q>, input?: SelectionInput<Q>): SelectionSnapshot<Q> {
  const current = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const latest = useRef(input)
  useLayoutEffect(() => { latest.current = input }, [input])
  const signature = input ? hashKey([input]) : undefined
  useLayoutEffect(() => { if (signature !== undefined && latest.current) controller.update(latest.current) }, [controller, signature])
  const ownsLifecycle = input !== undefined
  useLayoutEffect(() => { if (ownsLifecycle) return () => controller.disconnect() }, [controller, ownsLifecycle])
  return input && !controller.isCurrentInput(input) ? { ...current, ...input,
    phase: input.enabled ? input.active === false ? 'suspended' : 'pruning' : 'none', record: undefined, acknowledged: undefined,
    count: '0', requestedRows: {}, requestedAllFiltered: false, committedMembership: undefined, error: undefined } : current
}
