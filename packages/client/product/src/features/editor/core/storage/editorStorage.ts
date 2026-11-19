/**
 * The single editor-scoped key-value persistence seam.
 *
 * This module is the ONLY editor code that touches `window.localStorage`.
 * Routing every editor preference through here gives the backend one swap point
 * and keeps all keys in one registry — no scattered raw access, no per-call-site
 * try/catch. (Theme persistence is app-wide + Zustand-managed and deliberately
 * stays out of this seam.)
 *
 * Every key is namespaced under `editor:` and every value round-trips through
 * JSON. All access is SSR / private-mode safe: a missing `window`, a quota
 * error, or corrupt JSON degrades to the supplied fallback / a silent no-op.
 */

/** Registry of editor storage keys — no magic strings at call sites. */
export const EDITOR_STORAGE_KEYS = {
  /** Versioned cards, view UI and pane layout, qualified by signed-in owner. */
  editorSpace: 'editorSpace',
  editorTabs: 'editorTabs',
  codePresentation: 'codePresentation',
  codeCanvasDeselections: 'codeCanvasDeselections',
  layersDisclosure: 'layersDisclosure',
  canvasAccessibility: 'canvasAccessibility',
  chatRecovery: 'chatRecovery',
  agentChatModeHistory: 'agentChatModeHistory',
  designApprovalMode: 'designApprovalMode',
  designAuthoringMode: 'designAuthoringMode',
  sidebarView: 'sidebarView',
  sidebarWidth: 'panel:sidebar:width',
  sidebarTasksWidth: 'panel:sidebar:tasks:width',
  sidebarLayersWidth: 'panel:sidebar:layers:width',
  sidebarTokensWidth: 'panel:sidebar:tokens:width',
  /** Whether the whole sidebar cluster is folded away (the titlebar toggle). */
  sidebarCollapsed: 'panelsCollapsed',
  inspectorWidth: 'panel:inspector:width',
  inspectorCollapsed: 'panel:inspector:collapsed',
  /** The original combined-panel width remains the Tokens width. */
  workSpaceWidth: 'panel:workSpace:width',
  tokensPanelCollapsed: 'panel:tokens:collapsed',
  workSpaceView: 'panel:workSpace:view',
  agentsPanelWidth: 'panel:agents:width',
  /** Whether the reader dismissed the canvas-side Tokens module. */
  canvasTokensRequested: 'canvasTokensRequested',
  canvasPreferences: 'canvasPreferences',
  /**
   * Read-once legacy key: the retired autocomplete mode (`off | local | jev`).
   * Nothing writes it any more; `canvasPreferences` reads it once to migrate
   * the setting and then removes it.
   */
  canvasAutocomplete: 'canvasAutocomplete',
  /** User-defined frame sizes shown in the "Create Frame" inspector's Custom group. */
  customFramePresets: 'customFramePresets',
  /** Collapsed page groups, keyed by workspace id then group id. */
  pageGroupCollapse: 'pageGroupCollapse',
  /**
   * The pages this reader has OPEN as tabs, keyed by workspace id. A reader's
   * working set, not the document's: closing a tab hides the page from this
   * reader's strip and nobody else's.
   */
  openPageTabs: 'openPageTabs',
  /**
   * Heights the reader dragged the canvas column's modules to, keyed by
   * workspace id then module.
   *
   * Per WORKSPACE rather than per browser, unlike the panel widths above. A
   * panel width is a working preference that travels with the reader; how tall
   * the Layers card wants to be is a fact about the DOCUMENT it was dragged
   * over — a file of four frames and one of four hundred want different
   * columns, and carrying one document's arrangement into the next is how a
   * reader arrives to a column arranged for something else.
   */
  canvasModuleHeights: 'canvasModuleHeights',
} as const;

const PREFIX = 'editor:';

/** Namespaces a key so every editor entry shares one `editor:` prefix. */
const namespaced = (key: string): string => `${PREFIX}${key}`;

/** Reads + JSON-parses a value; returns `fallback` on miss / parse error. */
function get<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(namespaced(key));
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    // Storage unavailable (private mode / SSR) or corrupt JSON — use fallback.
    return fallback;
  }
}

/** JSON-stringifies + writes a value; silently drops the write on failure. */
function set<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(namespaced(key), JSON.stringify(value));
  } catch {
    // Quota exceeded / storage unavailable — drop the write.
  }
}

/** Removes a stored value; no-op when storage is unavailable. */
function remove(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(namespaced(key));
  } catch {
    // Storage unavailable — nothing to clean up.
  }
}

/** Removes one preference family, including document-qualified entries. */
function removePrefix(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    const prefix = namespaced(key);
    const keys = Array.from(
      { length: window.localStorage.length },
      (_, index) => window.localStorage.key(index),
    );
    for (const storedKey of keys)
      if (storedKey === prefix || storedKey?.startsWith(`${prefix}:`))
        window.localStorage.removeItem(storedKey);
  } catch {
    // Storage unavailable — nothing to clean up.
  }
}

export const editorStorage = { get, set, remove, removePrefix };

/**
 * Connects shared panel controllers to the editor-owned storage namespace.
 * Keeping this adapter here lets every editor panel share the same persistence
 * seam without teaching the shared Panel or AppShell primitives about editor
 * keys.
 */
export function editorPanelPersistence({
  sizeKey,
  collapsedKey,
}: {
  sizeKey?: string;
  collapsedKey?: string;
}) {
  return {
    storage: editorStorage,
    sizeKey,
    collapsedKey,
  };
}

/** One workspace's module heights, and the map holding every workspace's. */
type ModuleHeights = Record<string, number>;
type ModuleHeightsByWorkspace = Record<string, ModuleHeights>;

/** Keeps only finite numbers — a corrupt entry is dropped, not thrown on. */
function sanitizeModuleHeights(value: unknown): ModuleHeights {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(
      ([, height]) => typeof height === 'number' && Number.isFinite(height),
    ),
  ) as ModuleHeights;
}

/** Every workspace's module heights, sanitized on the way out of storage. */
function readModuleHeights(): ModuleHeightsByWorkspace {
  const value = get<unknown>(EDITOR_STORAGE_KEYS.canvasModuleHeights, {});
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(
      ([workspaceId, heights]) => [workspaceId, sanitizeModuleHeights(heights)],
    ),
  );
}

/**
 * The same `PanelPersistence` shape `editorPanelPersistence` returns, scoped to
 * ONE workspace: reads and writes land under that workspace's slot of a single
 * `canvasModuleHeights` entry, so the whole product still holds one key per
 * concern rather than one per document.
 *
 * Its `get` returns the supplied fallback when nothing is stored, which is what
 * lets a caller ask `get(key, null)` and learn whether the reader has ever
 * dragged this module — a height stored and a height defaulted are otherwise
 * the same number.
 *
 * Shaped after `pageGroupCollapse`, the other per-workspace preference, down to
 * sanitizing on read: `localStorage` is shared with every other tab and version
 * of the app, so what comes back out of it is untrusted.
 */
export function workspaceModulePersistence({
  workspaceId,
  legacyKey,
  sizeKey,
}: {
  workspaceId: string;
  legacyKey?: string;
  sizeKey: string;
}) {
  return {
    storage: {
      get<T>(key: string, fallback: T): T {
        const all = readModuleHeights();
        const stored: unknown =
          all[workspaceId]?.[key] ??
          (legacyKey ? all[legacyKey]?.[key] : undefined);
        return stored === undefined ? fallback : (stored as T);
      },
      set<T>(key: string, value: T): void {
        if (typeof value !== 'number' || !Number.isFinite(value)) return;
        const all = readModuleHeights();
        set(EDITOR_STORAGE_KEYS.canvasModuleHeights, {
          ...all,
          [workspaceId]: { ...all[workspaceId], [key]: value },
        });
      },
    },
    sizeKey,
  };
}
