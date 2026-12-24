import { decodeProblem, type QueryResult, type TableBootstrap } from '../contracts/index.js'
import { RemoteTableError, type RemoteTransport } from './types.js'

/** HTTP reads for the standard route pair. The controller validates successful documents. */
export function createHttpTableTransport(baseUrl: string, fetcher: typeof fetch = fetch): RemoteTransport {
  const root = baseUrl.replace(/\/+$/, '')
  async function read<T>(route: string, signal: AbortSignal, body?: unknown): Promise<T> {
    const response = await fetcher(root + '/' + route, {
      signal,
      credentials: 'same-origin',
      ...(body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
    })
    if (response.ok) return response.json()
    try {
      const problem = decodeProblem(await response.json())
      if (problem.status === response.status) throw new RemoteTableError(problem)
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof RemoteTableError) throw error
    }
    if (response.status === 403)
      throw new RemoteTableError({
        status: 403,
        code: 'accessDenied',
        message: 'Access denied (403).',
        recovery: 'reauthenticate',
      })
    throw new Error(`Table request failed (${response.status}).`)
  }
  return {
    bootstrap: (_, signal) => read<TableBootstrap>('bootstrap', signal),
    query: (_, query, signal) => read<QueryResult>('query', signal, query),
  }
}
