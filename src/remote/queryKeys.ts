import type { RemoteQueryKeys } from './types.js'

/** Principal/table/context/revision/query identity is shared by reads, cancellation and confirmed-write invalidation. */
export const remoteTableKeys: RemoteQueryKeys = {
  scope: identity => ['table-workbench', identity.principal, identity.table],
  bootstrap: identity => ['table-workbench', identity.principal, identity.table, 'bootstrap', identity.context],
  query: (identity, query) => ['table-workbench', identity.principal, identity.table, 'query', identity.context, query.revision, query],
}
