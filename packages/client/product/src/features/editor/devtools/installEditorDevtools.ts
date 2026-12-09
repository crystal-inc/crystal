import { getDevTraceStore, installDevTrace } from '@repo/shared';

export const EDITOR_DEVTOOLS_INSTALL_SENTINEL =
  'CRYSTAL_EDITOR_DEVTOOLS_TRACE_INSTALL';

/**
 * Where the opt-in survives a reload. `sessionStorage`, deliberately: the trace
 * is an instrument that changes what it measures, so an opt-in must never
 * outlive the tab that asked for it. A reload while reproducing keeps tracing
 * on; tomorrow's session starts clean.
 */
export const EDITOR_TRACE_PREFERENCE_KEY = 'crystal.devtools.trace';

const listeners = new Set<() => void>();

function sessionStore(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    // A privacy mode / sandboxed frame throws on access rather than returning null.
    return null;
  }
}

function readStoredPreference(): boolean {
  return sessionStore()?.getItem(EDITOR_TRACE_PREFERENCE_KEY) === 'on';
}

function writeStoredPreference(enabled: boolean): void {
  const storage = sessionStore();
  if (!storage) return;
  try {
    if (enabled) storage.setItem(EDITOR_TRACE_PREFERENCE_KEY, 'on');
    else storage.removeItem(EDITOR_TRACE_PREFERENCE_KEY);
  } catch {
    // A full or blocked quota loses the preference across reloads, nothing else.
  }
}

/** Is the development trace store installed and collecting right now? */
export function isEditorTraceEnabled(): boolean {
  return getDevTraceStore() !== null;
}

/**
 * Install or dispose the development trace store, and remember the choice for
 * this tab.
 *
 * Installing is what makes `devTrace(...)` collect: with no store installed the
 * publisher returns before it resolves its details factory, so an un-asked-for
 * trace costs one call and one null check per event rather than a normalize +
 * freeze + append. That difference is the whole point of the switch — the trace
 * was live inside the recording the renderer audit was built on, which put the
 * instrument's own cost inside every number it produced.
 */
export function setEditorTraceEnabled(enabled: boolean): void {
  const wasEnabled = isEditorTraceEnabled();
  if (enabled)
    installDevTrace({ installationId: EDITOR_DEVTOOLS_INSTALL_SENTINEL });
  else getDevTraceStore()?.dispose();
  writeStoredPreference(enabled);
  if (isEditorTraceEnabled() !== wasEnabled) {
    for (const listener of listeners) listener();
  }
}

/** Subscribe to enable/disable transitions. Returns an unsubscribe. */
export function subscribeEditorTrace(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The DEV boundary hook (`ProductApp`). It does NOT install the trace — it only
 * restores an opt-in this tab made earlier, so a DEV session that never asked
 * for the trace runs without it. The Logs tab owns the switch.
 */
export function installEditorDevtools(): void {
  if (readStoredPreference()) setEditorTraceEnabled(true);
}
