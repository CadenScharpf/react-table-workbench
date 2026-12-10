import { InfiniteQueryObserver, type QueryClient, type QueryKey } from '@tanstack/react-query'
import type { FilterValuesModel, FilterValuesPage, FilterValuesState } from './types.js'

const retired: FilterValuesState = Object.freeze({ values: [], hasMore: false, isPending: false, isFetching: false, isError: false, error: undefined })

/** Keeps Query's observer/counting/cancellation behavior behind the renderer-neutral interface. */
export function observeFilterValues(options: {
  client: QueryClient; key: QueryKey; current: () => boolean; subscribeScope: (listener: () => void) => () => void
  read: (offset: number, signal: AbortSignal, active: () => boolean) => Promise<FilterValuesPage>
}): FilterValuesModel {
  let subscribers = 0
  const observer = new InfiniteQueryObserver(options.client, {
    queryKey: options.key, initialPageParam: 0, retry: false, staleTime: 5000, gcTime: 5 * 60_000,
    queryFn: ({ pageParam, signal }) => options.read(pageParam, signal, () => subscribers > 0),
    getNextPageParam: (last, pages) => last.hasMore ? pages.reduce((offset, page) => offset + page.values.length, 0) : undefined,
  })
  let previous: ReturnType<typeof observer.getCurrentResult> | undefined
  let snapshot: FilterValuesState = retired
  return {
    subscribe(listener) {
      subscribers++
      const stopScope = options.subscribeScope(listener), stopQuery = observer.subscribe(listener)
      return () => { subscribers--; stopQuery(); stopScope() }
    },
    getSnapshot() {
      if (!options.current()) return retired
      const result = observer.getCurrentResult()
      if (previous !== result) {
        previous = result
        snapshot = Object.freeze({ values: Object.freeze(result.data?.pages.flatMap(page => page.values) ?? []),
          hasMore: !!result.hasNextPage, isPending: result.isPending, isFetching: result.isFetching, isError: result.isError,
          error: result.isError ? 'Filter values could not be loaded. Retry values or use conditions.' : undefined })
      }
      return snapshot
    },
    loadMore() { if (options.current()) void observer.fetchNextPage().catch(() => undefined) },
    retry() { if (options.current()) void observer.refetch().catch(() => undefined) },
    dispose() { observer.destroy() },
  }
}
