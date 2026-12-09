import { unimplementedRuntimePorts } from '../../../src/frontends/session/stubs';
import type { HostId } from '../../../src/host';
import type { EventsHub } from '../../../src/frontends/runtime/events';
import type { SessionActionRunner } from '../../../src/frontends/session/action';
import type {
  PluginRuntime,
  PluginUI,
  PluginUIShowOptions,
} from '../../../src/frontends/session/types';

/**
 * A capturing {@link PluginUI} fake for the SDK `ui.*` façade tests (R4, layer D).
 * It records the RAW payloads the façade hands the neutral runtime (each façade
 * owns its OWN envelope, so what lands in `posted` is exactly what crosses the
 * neutral seam), the `(source, opts)` a `show` mounts, resize dims + close count,
 * and lets a test `deliver(payload)` an inbound message to whatever handler the
 * façade registered via `runtime.ui.onMessage`.
 */
export function makeFakeUi() {
  const posted: unknown[] = [];
  const shown: { source: string; opts: PluginUIShowOptions }[] = [];
  const state = {
    resized: null as { width: number; height: number } | null,
    closed: 0,
    subscriptions: 0,
  };
  let inbound: ((payload: unknown) => void) | undefined;

  const ui: PluginUI = {
    show: (source, opts) => {
      shown.push({ source, opts });
    },
    postMessage: (payload) => {
      posted.push(payload);
    },
    onMessage: (cb) => {
      state.subscriptions++;
      inbound = cb;
    },
    resize: (width, height) => {
      state.resized = { width, height };
    },
    close: () => {
      state.closed++;
    },
  };

  return {
    ui,
    posted,
    shown,
    /** Simulate a message arriving at the handler the façade registered. */
    deliver: (payload: unknown): void => inbound?.(payload),
    get resized(): { width: number; height: number } | null {
      return state.resized;
    },
    get closed(): number {
      return state.closed;
    },
    /** How many times the façade subscribed via `runtime.ui.onMessage` (a single dispatcher is expected). */
    get subscriptions(): number {
      return state.subscriptions;
    },
  };
}

/**
 * A {@link PluginRuntime} for a `ui.*` façade test: the capturing `ui` above,
 * never-silent stubs for the other R5 ports, and inert `events` / `closeSession`
 * (the ui façade tests never touch scene ops or the events hub).
 */
export function makeUiRuntime(ui: PluginUI, host: HostId): PluginRuntime {
  const events: EventsHub = { on() {}, off() {}, dispose() {} };
  return {
    ...unimplementedRuntimePorts(host),
    ui,
    events,
    closeSession: () => {},
  };
}

/**
 * A {@link SessionActionRunner} for the `ui.*` façade tests. The session ui façade
 * now wraps every inbound-message dispatch in `run('plugin: message', …)` so a
 * scene write in `onmessage` becomes one undo entry — therefore `run` must invoke
 * its handler (synchronously; these tests' handlers touch no scene ops, so the
 * commit path is irrelevant and skipped). `current` / `commitBoundary` still throw:
 * a scene op reaching them is a test bug (this suite never exercises scene ops).
 */
export function stubActionRunner<F>(): SessionActionRunner<F> {
  const fail = (): never => {
    throw new Error(
      'stubActionRunner: scene ops are not exercised by ui façade tests',
    );
  };
  return {
    run: <R>(_label: string, handler: () => R | Promise<R>) =>
      Promise.resolve(handler()),
    dispatch: (_label: string, handler: () => void | Promise<void>) => {
      void Promise.resolve(handler()).catch(() => {});
    },
    current: fail,
    commitBoundary: fail,
  };
}
