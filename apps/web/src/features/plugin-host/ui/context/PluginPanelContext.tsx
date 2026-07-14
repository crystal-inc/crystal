/* eslint-disable react-refresh/only-export-components --
 * Compound context module: the guarded `usePluginPanel` hook is co-located with
 * its `PluginPanelProvider` (same shape as the editor's other compound context
 * files, e.g. canvas-context-menu). Fast Refresh can't isolate the two, which is
 * fine — this pair is the compound's single context source of truth. */
/**
 * The Plugins-panel compound context (R4, layer E). Holds the `{ state, actions,
 * meta }` the panel's presentational children read — zero domain logic in the
 * components themselves.
 *
 * The Provider is where the plugin-host meets the workspace: it builds a
 * {@link WorkspaceSurface} off the active `WorkspaceDoc` (the same
 * `createWorkspaceSurface` the AI bridge is wired with at bootstrap — there is no
 * shared surface accessor, so each running plugin gets its own surface scoped to
 * its session `AbortController`) and drives {@link openPlugin}. Running plugin UI
 * STATE lives in `pluginHostStore` (read via `usePluginHost`); the live
 * `PluginSession` handle is imperative and kept in a ref (never in React state).
 */

import {
  createContext,
  use,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { PluginSession } from '@glaze/universal-plugin/session';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { createWorkspaceSurface } from '@/features/workspace-surface';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { openPlugin } from '../../core/openPlugin';
import { usePluginHost } from '../../core/hooks/usePluginHost';
import type { PluginHostUi } from '../../core/pluginHostStore';
import { AVAILABLE_PLUGINS, type PluginEntry } from '../../plugins/registry';

interface State {
  /** The plugins available to run (v1: the bundled list). */
  plugins: readonly PluginEntry[];
  /** Id of the running plugin, or `null` when none runs. */
  openPluginId: string | null;
  /** The UI the running plugin is currently showing, or `null`. */
  ui: PluginHostUi | null;
}

interface Actions {
  /** Run a plugin — tears down any current session first (one plugin at a time). */
  run: (entry: PluginEntry) => void;
  /** Close the running plugin: end its session, clear its UI. */
  close: () => void;
}

interface Meta {
  /** Whether `id` is the currently-running plugin. */
  isRunning: (id: string) => boolean;
}

interface PluginPanelValue {
  state: State;
  actions: Actions;
  meta: Meta;
}

const PluginPanelContext = createContext<PluginPanelValue | null>(null);

/** Read the Plugins-panel context. Throws outside `<PluginPanel.Provider>`. */
export function usePluginPanel(): PluginPanelValue {
  const ctx = use(PluginPanelContext);
  if (!ctx) throw new Error('PluginPanel.* components must be used within <PluginPanel.Provider>');
  return ctx;
}

export function PluginPanelProvider({ children }: { children: ReactNode }) {
  const doc = useWorkspaceDoc();
  const { ui, openPluginId, setOpenPlugin, clearUi } = usePluginHost();

  // Imperative session handles — deliberately refs, not React state (a live
  // `PluginSession` / `AbortController` must never drive a re-render).
  const sessionRef = useRef<PluginSession | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const teardown = useCallback(() => {
    sessionRef.current?.close();
    sessionRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const run = useCallback(
    (entry: PluginEntry) => {
      // One plugin at a time — end any current session before starting the next.
      teardown();
      clearUi();
      const ac = new AbortController();
      abortRef.current = ac;
      setOpenPlugin(entry.id);
      const surface = createWorkspaceSurface(doc, presenceProvider, ac.signal);
      openPlugin(entry.module, entry.host, surface, { signal: ac.signal, pluginId: entry.id, doc })
        .then((session) => {
          // A close/replace that raced the async open wins — drop this session.
          if (ac.signal.aborted) {
            session.close();
            return;
          }
          sessionRef.current = session;
        })
        .catch((err: unknown) => {
          console.error('[plugin-host] failed to run plugin', err);
          if (abortRef.current === ac) {
            teardown();
            setOpenPlugin(null);
            clearUi();
          }
        });
    },
    [doc, teardown, setOpenPlugin, clearUi],
  );

  const close = useCallback(() => {
    teardown();
    setOpenPlugin(null);
    clearUi();
  }, [teardown, setOpenPlugin, clearUi]);

  // Tear the session down if the panel unmounts while a plugin is running.
  useMountEffect(() => teardown);

  const value = useMemo<PluginPanelValue>(
    () => ({
      state: { plugins: AVAILABLE_PLUGINS, openPluginId, ui },
      actions: { run, close },
      meta: { isRunning: (id: string) => openPluginId === id },
    }),
    [openPluginId, ui, run, close],
  );

  return <PluginPanelContext value={value}>{children}</PluginPanelContext>;
}
