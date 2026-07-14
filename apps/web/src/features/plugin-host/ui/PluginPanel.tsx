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
import { Button } from '@repo/ui-kit/buttons/Button';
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
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-foreground/10"
            >
              <span className="flex-1 truncate text-section-label text-foreground">{entry.name}</span>
              {running ? (
                <Button
                  variant="ghost"
                  icon={<X size={12} />}
                  onClick={actions.close}
                  aria-label={`Close ${entry.name}`}
                >
                  Close
                </Button>
              ) : (
                <Button
                  variant="primary"
                  icon={<Play size={12} />}
                  onClick={() => actions.run(entry)}
                  aria-label={`Run ${entry.name}`}
                >
                  Run
                </Button>
              )}
            </li>
          );
        })}
      </ul>

      {/* Install-from-URL / manifest registry is a later phase — this disabled
          affordance signals where it will live. */}
      <Button
        variant="ghost"
        disabled
        title="Installing plugins from a URL is coming soon"
        className="w-full border border-dashed border-border"
      >
        Load plugin…
      </Button>

      {state.ui && (
        <div className="overflow-hidden rounded-lg border border-border">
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
