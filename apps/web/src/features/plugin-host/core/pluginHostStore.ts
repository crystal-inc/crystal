/**
 * Session-local state for the plugin runtime host (R4).
 *
 * Which plugin is open and what UI it is currently showing is per-user, transient
 * state — it lives here, NOT in the `WorkspaceDoc` (a running plugin's panel is
 * "what I'm doing in my tab", never something a collaborator should see). Mirrors
 * the `core/stores/` convention: `create()` is called here, and components reach
 * this store only through `core/hooks/usePluginHost.ts` — never directly.
 *
 * The `ui` slot is the neutral, unwrapped view model written by `core/uiHost.ts`
 * (the `@glaze/universal-plugin` `PluginUI` impl). `source` is inline HTML (`kind: 'html'`,
 * figma.showUI) or a URL (`kind: 'url'`, penpot.ui.open); R4c's `PluginIframe`
 * renders it as `srcdoc` / `src` accordingly.
 */

import { create } from 'zustand';

/** The currently-shown plugin UI — the view model R4c's `PluginIframe` renders. */
export interface PluginHostUi {
  /** Internal session ownership token used to prevent stale teardown clearing a replacement UI. */
  owner?: symbol;
  /** `'html'` → inline srcdoc iframe; `'url'` → src iframe. */
  kind: 'html' | 'url';
  /** Inline HTML (html kind) or the URL (url kind). */
  source: string;
  width: number;
  height: number;
  visible: boolean;
  title?: string;
}

interface PluginHostState {
  /** Id of the plugin whose session is currently open, or `null` when none runs. */
  openPluginId: string | null;
  /** The UI the open plugin is showing, or `null` when it shows none. */
  ui: PluginHostUi | null;

  setUi: (ui: PluginHostUi) => void;
  clearUi: (owner?: symbol) => void;
  /** Resize the shown UI; no-op when no UI is shown. */
  setSize: (width: number, height: number, owner?: symbol) => void;
  setOpenPlugin: (id: string | null) => void;
}

export const usePluginHostStore = create<PluginHostState>((set) => ({
  openPluginId: null,
  ui: null,

  setUi: (ui) => set({ ui }),
  clearUi: (owner) => set((s) => (!owner || s.ui?.owner === owner ? { ui: null } : s)),
  setSize: (width, height, owner) =>
    // Returning the same state object when there is no UI keeps the store
    // referentially stable → no spurious re-render.
    set((s) => (s.ui && (!owner || s.ui.owner === owner) ? { ui: { ...s.ui, width, height } } : s)),
  setOpenPlugin: (openPluginId) => set({ openPluginId }),
}));
