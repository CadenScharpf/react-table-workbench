/** Cancellable artifact sink context; no browser or Query implementation is imported. */
export type ExportArtifactDelivery = { signal: AbortSignal; fileName: string; isCurrent: () => boolean }
