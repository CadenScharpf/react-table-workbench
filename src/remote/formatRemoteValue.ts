import type { Scalar } from '../contracts/index.js'

/** Keep canonical precision and temporal text when a host has no display override. */
export function formatRemoteValue(value: Scalar | undefined): string {
  return !value || value.kind === 'null' ? '—' : String(value.value)
}
