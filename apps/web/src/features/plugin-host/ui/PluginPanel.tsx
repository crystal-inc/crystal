/* eslint-disable react-refresh/only-export-components --
 * Compound namespace assembly: this file exports the `PluginPanel.{Provider,Root}`
 * object next to the local `PluginPanelRoot` component — the single import surface
 * for the compound (mirrors `leftViews.tsx`'s registry-plus-components co-location).
 * Fast Refresh can't isolate the const from the component; that's expected here. */
/**
 * `PluginPanel` — the Plugins view compound (R4, layer E: the user-facing "run a
 * plugin" affordance). It lists the available plugins, runs/closes one, and hosts
 * the running plugin's own UI in a sandboxed {@link PluginIframe}.
 *
 * Zero domain logic in the components — everything (the surface, the session, the
 * running-UI state) comes from `usePluginPanel` (see `context/PluginPanelContext`).
 * Consumed as a namespace: `<PluginPanel.Provider><PluginPanel.Root/></…>`.
 */

import { Play, X } from 'lucide-react';
import { PluginPanelProvider, usePluginPanel } from './context/PluginPanelContext';
import { PluginIframe } from './PluginIframe';

/** The list of runnable plugins + the running plugin's iframe UI. */
function PluginPanelRoot() {
  const { state, actions, meta } = usePluginPanel();

  return (
    <div className="flex flex-1 min-h-0 flex-col gap-3 p-3">
      <ul className="flex flex-col gap-1">
        {state.plugins.map((entry) => {
          const running = meta.isRunning(entry.id);
          return (
            <li
              key={entry.id}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-foreground/5"
            >
              <span className="flex-1 truncate text-[12px] text-foreground">{entry.name}</span>
              {running ? (
                <button
                  type="button"
                  onClick={actions.close}
                  aria-label={`Close ${entry.name}`}
                  className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-foreground-muted hover:bg-foreground/10 hover:text-foreground cursor-pointer"
                >
                  <X size={12} />
                  Close
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => actions.run(entry)}
                  aria-label={`Run ${entry.name}`}
                  className="flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground hover:bg-primary/90 cursor-pointer"
                >
                  <Play size={12} />
                  Run
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {/* Install-from-URL / manifest registry is a later phase — this disabled
          affordance signals where it will live. */}
      <button
        type="button"
        disabled
        title="Installing plugins from a URL is coming soon"
        className="rounded-lg border border-dashed border-foreground/15 px-2 py-2 text-[11px] text-foreground-muted opacity-60"
      >
        Load plugin…
      </button>

      {state.ui && (
        <div className="mt-1 overflow-hidden rounded-lg border border-foreground/10">
          <PluginIframe />
        </div>
      )}
    </div>
  );
}

export const PluginPanel = {
  Provider: PluginPanelProvider,
  Root: PluginPanelRoot,
} as const;
