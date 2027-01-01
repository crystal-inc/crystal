/**
 * Memory this page holds outside its documents, as far as it can be read for
 * the price of a property: `nativeDiagnosticsHost` tells the shell.
 */
interface TextCore {
  readonly HEAPU8: Uint8Array;
}

// Weak: counting a heap must not keep it.
let textCores: WeakRef<TextCore>[] = [];
let checkpoints = 0;
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

export function trackTextCore(core: TextCore): void {
  textCores.push(new WeakRef(core));
}

/** The heaps of this thread's text cores, the fonts copied into them included. */
export function textCoreMegabytes(): number {
  let bytes = 0;
  textCores = textCores.filter((ref) => {
    const core = ref.deref();
    bytes += core?.HEAPU8.byteLength ?? 0;
    return core !== undefined;
  });
  return Math.round(bytes / (1024 * 1024));
}

/** A worker rebuilds a document's journal from now until the returned function is called. */
export function beginJournalCheckpoint(): () => void {
  checkpoints += 1;
  if (checkpoints === 1) changed();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    checkpoints -= 1;
    if (checkpoints === 0) changed();
  };
}

export function isJournalCheckpointRunning(): boolean {
  return checkpoints > 0;
}

export function onJournalCheckpointChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
