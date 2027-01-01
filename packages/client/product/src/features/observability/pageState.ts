import type { ClientHost } from '@/platform/ClientHost';
import { isAgentWorking } from '@/shared/agent-work/agentWork';

type DiagnosticsHost = NonNullable<ClientHost['nativeDiagnostics']>;
type PageState = ReturnType<
  Parameters<NonNullable<DiagnosticsHost['reportPageState']>>[0]
>;

/** What is read of an open file: sizes its graphs already know. */
interface OpenFile {
  /** Everything heavy a file holds leads back to it. */
  readonly ydoc: object;
  getPages(): readonly {
    readonly isSceneGraphLoaded: boolean;
    readonly sceneGraph: { getNodeCount?(): number | undefined };
  }[];
}

/**
 * How old the shell's copy can be while the page's timers run. An agent counts
 * as working for longer than this after its last call, so none is missed.
 */
export const PAGE_STATE_INTERVAL_MS = 30_000;

let open: { file: OpenFile | null } | null = null;
let opened = 0;
/**
 * Files closed since the page loaded, until their memory is reclaimed. The last
 * one often stays until the user's next click: React keeps its last event target.
 */
let closed: WeakRef<object>[] = [];
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* A diagnostic must not keep a file from opening or closing. */
    }
  }
};

/** The editor shows `file` from now until the returned function is called. Never throws. */
export function observeOpenFile(file: OpenFile): () => void {
  const shown: { file: OpenFile | null } = { file };
  open = shown;
  opened += 1;
  changed();
  return () => {
    const closing = shown.file;
    if (!closing) return;
    // The caller may keep this function longer than the file.
    shown.file = null;
    if (open === shown) open = null;
    if (closing.ydoc) closed.push(new WeakRef(closing.ydoc));
    changed();
  };
}

/** Layers of the pages already loaded. Reads sizes only, never the layers. */
function layersOf(file: OpenFile): number | null {
  let layers = 0;
  for (const page of file.getPages()) {
    if (!page.isSceneGraphLoaded) continue;
    const count = page.sceneGraph.getNodeCount?.();
    if (count === undefined) return null;
    layers += count;
  }
  return layers;
}

function closedFilesInMemory(): number {
  const current = open?.file?.ydoc;
  const held = new Set<object>();
  closed = closed.filter((ref) => {
    const file = ref.deref();
    // Opened again: the same file, no longer a closed one.
    if (!file || file === current || held.has(file)) return false;
    held.add(file);
    return true;
  });
  return held.size;
}

export function readPageState(): PageState {
  const file = open?.file ?? null;
  return {
    inSight: document.visibilityState === 'visible',
    fileOpen: file !== null,
    fileLayers: file && layersOf(file),
    filesOpened: opened,
    closedFilesInMemory: closedFilesInMemory(),
    agentWorking: isAgentWorking(),
  };
}

/**
 * Keeps the shell's copy of the page's state current: the page cannot describe
 * itself once its process has ended. Told at once when a file opens or closes
 * and when the page goes out of sight or returns, else periodically.
 */
export function watchPageState(host: DiagnosticsHost): () => void {
  if (!host.reportPageState) return () => {};
  const report = () => {
    // An older shell, or one that is closing: nothing the page depends on.
    void host.reportPageState!(readPageState).catch(() => {});
  };
  const timer = setInterval(report, PAGE_STATE_INTERVAL_MS);
  document.addEventListener('visibilitychange', report);
  listeners.add(report);
  report();
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', report);
    listeners.delete(report);
  };
}
