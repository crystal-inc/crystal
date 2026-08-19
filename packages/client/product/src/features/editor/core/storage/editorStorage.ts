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
  canvasAccessibility: 'canvasAccessibility',
  sidebarView: 'sidebarView',
  sidebarWidth: 'panel:sidebar:width',
  /** Whether the whole sidebar cluster is folded away (the titlebar toggle). */
  sidebarCollapsed: 'panelsCollapsed',
  inspectorWidth: 'panel:inspector:width',
  inspectorCollapsed: 'panel:inspector:collapsed',
  workSpaceWidth: 'panel:workSpace:width',
  workSpaceCollapsed: 'panel:workSpace:collapsed',
  /** Whether the reader dismissed the canvas-side Tokens module. */
  canvasTokensRequested: 'canvasTokensRequested',
  /** Height of the Token Themes + Sets region above the Tokens list. */
  tokensTopHeight: 'panel:tokens:top:height',
  canvasPreferences: 'canvasPreferences',
  /** User-defined frame sizes shown in the "Create Frame" inspector's Custom group. */
  customFramePresets: 'customFramePresets',
  /** Collapsed page groups, keyed by workspace id then group id. */
  pageGroupCollapse: 'pageGroupCollapse',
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

export const editorStorage = { get, set, remove };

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
