import type { HostId } from '../../host';
import { createEventsHub } from '../runtime/events';
import { createSessionActionRunner } from './action';
import {
  figmaFacade,
  figmaSessionFacade,
  type FigmaLike,
} from '../facade/figma/figmaFacade';
import {
  penpotFacade,
  penpotSessionFacade,
  type PenpotLike,
} from '../facade/penpot/penpotFacade';
import { Unimplemented } from '../../errors';
import type { DegradeSink } from '../../degrade';
import type {
  OpenPluginSessionOptions,
  PluginModule,
  PluginRuntime,
  PluginSession,
  SessionBackend,
} from './types';

/**
 * Open a long-lived plugin session (R3).
 *
 * Composes the four seams: the R1 rich reads + commit and the R5 ports (from
 * `backend`), the R2 events hub (`createEventsHub` over `backend.events`), and the
 * per-host SESSION façade (`figmaSessionFacade` / `penpotSessionFacade` closing
 * over a {@link createSessionActionRunner}). It then runs `pluginModule.main(global)`
 * inside the FIRST action (`'plugin: run'` — one commit for everything `main`
 * writes) and stays alive on a session `AbortController` until `close()` /
 * `figma.closePlugin()` / an external `opts.signal` abort.
 *
 * After this resolves, `main` has run + its writes have committed; every
 * subsequently-fired event handler runs as its OWN labeled commit. `close()`
 * disposes the events hub and fires the session signal (idempotent, leak-free).
 */
export async function openPluginSession(
  backend: SessionBackend,
  host: HostId,
  pluginModule: PluginModule,
  opts: OpenPluginSessionOptions = {},
): Promise<PluginSession> {
  const ac = new AbortController();
  const hub = createEventsHub(backend.events, ac.signal);

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    opts.signal?.removeEventListener('abort', close);
    hub.dispose();
    ac.abort();
    try {
      backend.ui.close();
    } catch {
      // A headless session may carry the never-silent UI stub. Session teardown
      // itself stays idempotent and must not fail because no UI was ever wired.
    }
  };
  // An external signal (workspace teardown, R4 panel close) runs the same complete
  // teardown path as plugin-driven closePlugin, including UI ownership release.
  if (opts.signal?.aborted) close();
  else opts.signal?.addEventListener('abort', close, { once: true });

  const runtime: PluginRuntime = {
    ui: backend.ui,
    storage: backend.storage,
    events: hub,
    fonts: backend.fonts,
    notify: backend.notify,
    viewport: backend.viewport,
    image: backend.image,
    export: backend.export,
    closeSession: close,
  };

  if (closed) return { runtime, close };

  try {
    await buildAndRunMain(
      host,
      backend,
      runtime,
      pluginModule,
      opts.onDegrade,
      opts.onError,
      ac.signal,
    );
  } catch (error) {
    close();
    throw error;
  }

  return { runtime, close };
}

/**
 * Per-host dispatch: build the inner-per-action façade + the session action
 * runner + the stable session global, then run `main` inside the first action.
 * Kept separate so the composition above stays host-agnostic. `onDegrade` rides
 * onto the action runner, so every action commit (`main`, event handlers,
 * `commitUndo` boundaries) fans its landed warnings to the sink.
 */
function buildAndRunMain(
  host: HostId,
  backend: SessionBackend,
  runtime: PluginRuntime,
  pluginModule: PluginModule,
  onDegrade: DegradeSink | undefined,
  onError: ((error: unknown) => void) | undefined,
  signal: AbortSignal,
): Promise<unknown> {
  switch (host) {
    case 'figma': {
      // Thread the export capability onto every per-action FacadeContext, so each
      // node proxy the action builds carries `node.exportAsync` (→ runtime.export).
      const runner = createSessionActionRunner<FigmaLike>(
        backend,
        (ctx) => figmaFacade({ ...ctx, export: runtime.export }),
        onDegrade,
        onError,
        signal,
      );
      const global = figmaSessionFacade(runtime, runner);
      return runner.run('plugin: run', () => pluginModule.main(global));
    }
    case 'penpot': {
      const runner = createSessionActionRunner<PenpotLike>(
        backend,
        (ctx) => penpotFacade({ ...ctx, export: runtime.export }),
        onDegrade,
        onError,
        signal,
      );
      const global = penpotSessionFacade(runtime, runner);
      return runner.run('plugin: run', () => pluginModule.main(global));
    }
    default:
      // crystal is the HOST backing, never the plugin dialect — a session runs a
      // figma OR penpot plugin. Any other host id is a never-silent error.
      throw new Unimplemented(`session:${host}`, host);
  }
}
