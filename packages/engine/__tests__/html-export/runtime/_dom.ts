import { vi } from 'vitest';
import type {
  BehaviorHostAdapter,
  CrystalApi,
  RuntimeDiagnostic,
} from '../../../src/html-export/runtime/types';
import type { TwinBehaviorEntry } from '../../../src/html-export/twin/types';

/**
 * The jsdom PAGE window: the global inline scripts (and therefore compiled
 * entries) run in. Under vitest it is neither `globalThis` nor what
 * `document.defaultView` returns, so it is fetched from inside a script; entry
 * code's `window.__log` lives here.
 */
export type PageWindow = Window & { __log: unknown[]; crystal?: CrystalApi };
let page: PageWindow | null = null;
export function pageWindow(): PageWindow {
  if (page) return page;
  const slot = document as unknown as { __crystalPageWindow?: PageWindow };
  const script = document.createElement('script');
  script.text = 'document.__crystalPageWindow = window;';
  document.documentElement.append(script);
  script.remove();
  page = slot.__crystalPageWindow ?? null;
  delete slot.__crystalPageWindow;
  if (!page) throw new Error('inline scripts do not run in this environment');
  return page;
}

/** Inert load: scripts assigned through innerHTML never run. */
export function loadDocument(html: string): void {
  document.documentElement.innerHTML = html.replace(/^<!doctype html>\n/i, '');
}

/** The first `.crystal-body` of a node. */
export function bodyOf(nodeId: string): HTMLElement {
  const body = document.querySelector<HTMLElement>(
    `[data-crystal-id="${nodeId}"] > .crystal-body`,
  );
  if (!body) throw new Error(`no body for ${nodeId}`);
  return body;
}

/** Entries of the loaded document's behavior manifest. */
export function manifestEntries(): TwinBehaviorEntry[] {
  const text = document.getElementById('crystal-behavior')?.textContent;
  if (!text) throw new Error('no behavior manifest');
  return (JSON.parse(text) as { entries: TwinBehaviorEntry[] }).entries;
}

export type RecordingHost = BehaviorHostAdapter & {
  diagnostics: RuntimeDiagnostic[];
  patchFailures: string[];
  navigations: { frameId: string; entryId: string }[];
  backs: number;
  readies: number;
};

export function recordingHost(): RecordingHost {
  const host: RecordingHost = {
    diagnostics: [],
    patchFailures: [],
    navigations: [],
    backs: 0,
    readies: 0,
    navigate: (frameId, entryId) => host.navigations.push({ frameId, entryId }),
    back: () => {
      host.backs++;
    },
    report: (diagnostic) => host.diagnostics.push(diagnostic),
    patchFailed: (message) => host.patchFailures.push(message),
    ready: () => {
      host.readies++;
    },
    dispose: () => {},
  };
  return host;
}

const TIMERS = [
  'setTimeout',
  'setInterval',
  'clearTimeout',
  'clearInterval',
] as const;

/**
 * `vi.useFakeTimers()` fakes the Node globals; the page window keeps jsdom's
 * own timers. Point the page window at the faked ones; call the returned
 * restore after the runtime is disposed.
 */
export function fakePageTimers(): () => void {
  vi.useFakeTimers();
  const win = pageWindow() as unknown as Record<string, unknown>;
  const saved = TIMERS.map((name) => [name, win[name]] as const);
  for (const name of TIMERS)
    win[name] = (globalThis as unknown as Record<string, unknown>)[name];
  return () => {
    for (const [name, value] of saved) win[name] = value;
    vi.useRealTimers();
  };
}
