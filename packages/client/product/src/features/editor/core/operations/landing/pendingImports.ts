/**
 * Imports in flight on this device: the frames holding their place on the
 * canvas, and the content written hidden behind them. Layers shows a frame
 * with a spinner and leaves its content out until the import reveals it.
 */
const placeholders = new Map<string, number>();
const content = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;
let nextImport = 0;

function notify(): void {
  version += 1;
  for (const listener of listeners) listener();
}

export interface PendingImportTracking {
  /** The import's current frames and hidden content roots. */
  update(
    placeholderIds: readonly string[],
    contentIds: readonly string[],
  ): void;
  end(): void;
}

export function trackPendingImport(): PendingImportTracking {
  const id = ++nextImport;
  const drop = () => {
    for (const [node, owner] of placeholders)
      if (owner === id) placeholders.delete(node);
    for (const [node, owner] of content) if (owner === id) content.delete(node);
  };
  return {
    update(placeholderIds, contentIds) {
      drop();
      for (const node of placeholderIds) placeholders.set(node, id);
      for (const node of contentIds) content.set(node, id);
      notify();
    },
    end() {
      drop();
      notify();
    },
  };
}

export const pendingImports = {
  /** Every frame holding an import's place, on any page. */
  placeholderIds: (): readonly string[] => [...placeholders.keys()],
  isPlaceholder: (id: string) => placeholders.has(id),
  isHiddenContent: (id: string) => content.has(id),
  version: () => version,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
