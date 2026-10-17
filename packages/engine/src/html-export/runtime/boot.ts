import { BEHAVIOR_MANIFEST_ELEMENT_ID } from '../emitBehavior';
import { installResponsiveHtmlPreview } from '../responsiveRuntime';
import type { ResponsiveDocument } from '../responsiveModel';
import type { TwinBehaviorEntry } from '../twin/types';
import { createBehaviorRuntime, type BehaviorRuntime } from './behaviorRuntime';
import {
  createStandaloneHostAdapter,
  createTwinHostAdapter,
  type StandalonePage,
} from './hostAdapters';
import { errorMessage, type BehaviorHostAdapter } from './types';
export interface CrystalDocumentRuntime {
  readonly behavior: BehaviorRuntime | null;
  dispose(): void;
}

/** The host when none is given: diagnostics go to the console, navigation is unavailable. */
function createConsoleHost(): BehaviorHostAdapter {
  return {
    navigate: (frameId, entryId) =>
      console.warn(
        '[crystal]',
        entryId,
        `navigate(${JSON.stringify(frameId)}) is not available here`,
      ),
    back: () => console.warn('[crystal]', '', 'back() is not available here'),
    report: ({ entryId, message }) =>
      console.warn('[crystal]', entryId, message),
    patchFailed: (message) => console.error('[crystal] patch-failed', message),
    ready: () => {},
    dispose: () => {},
  };
}

function parseJson(element: Element | null): unknown {
  if (!element) return undefined;
  try {
    return JSON.parse(element.textContent ?? '');
  } catch {
    return undefined;
  }
}

/** Entries of a parsed manifest, or null when it is not one; malformed entries are dropped. */
function manifestEntries(value: unknown): TwinBehaviorEntry[] | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw: unknown = (value as { entries?: unknown }).entries;
  if (!Array.isArray(raw)) return null;
  const entries: TwinBehaviorEntry[] = [];
  for (const item of raw as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const { entryId, nodeId, js, enabled } = item as Record<string, unknown>;
    if (
      typeof entryId === 'string' &&
      typeof nodeId === 'string' &&
      typeof js === 'string' &&
      typeof enabled === 'boolean'
    )
      entries.push({ entryId, nodeId, js, enabled });
  }
  return entries;
}

/** The host a manifest names, or null when it names none. */
function manifestHost(value: unknown): 'twin' | 'standalone' | null {
  if (typeof value !== 'object' || value === null) return null;
  const host: unknown = (value as { host?: unknown }).host;
  return host === 'twin' || host === 'standalone' ? host : null;
}

/** Page root key → the node id it stands for, from the manifest's parallel lists. */
function manifestPageNodes(value: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof value !== 'object' || value === null) return out;
  const { roots, pageNodes } = value as {
    roots?: unknown;
    pageNodes?: unknown;
  };
  if (!Array.isArray(roots) || !Array.isArray(pageNodes)) return out;
  roots.forEach((root: unknown, index) => {
    const node: unknown = pageNodes[index];
    if (typeof root === 'string' && typeof node === 'string')
      out.set(root, node);
  });
  return out;
}

/** Every `<main data-crystal-root>` page with its layout model, in document order. */
function readPages(
  doc: Document,
  pageNodes: ReadonlyMap<string, string>,
): StandalonePage[] {
  const scripts = [
    ...doc.querySelectorAll<HTMLElement>('script[data-crystal-layout-root]'),
  ];
  return [...doc.querySelectorAll<HTMLElement>('main[data-crystal-root]')].map(
    (main, index) => {
      const rootKey = main.getAttribute('data-crystal-root') ?? '';
      const layout =
        index === 0
          ? doc.getElementById('crystal-layout')
          : (scripts.find(
              (script) =>
                script.getAttribute('data-crystal-layout-root') === rootKey,
            ) ?? null);
      const model = parseJson(layout);
      return {
        rootKey,
        nodeId: pageNodes.get(rootKey) ?? rootKey,
        main,
        model:
          typeof model === 'object' && model !== null
            ? (model as ResponsiveDocument)
            : null,
      };
    },
  );
}

/** What a window keeps of its booted runtime. */
interface BootedDocument {
  readonly runtime: CrystalDocumentRuntime;
  readonly host: BehaviorHostAdapter;
}

/**
 * Where a window keeps its booted runtime. A registered symbol, so a second
 * copy of the runtime bundle in the same window (a separately evaluated
 * script) finds it too.
 */
const BOOTED = Symbol.for('crystal.document-runtime');

/**
 * The single entry of the exported document's runtime script: picks the host
 * the behavior manifest names (`env.host` overrides it), lays out the visible
 * page's responsive model when there is one and runs the behavior manifest
 * when there is one. Either may be absent — a standalone export with JS has
 * no model, a snapshot export has no manifest.
 *
 * Idempotent per window: booting a window that already runs a document
 * runtime returns that runtime instead of stacking a second set of global
 * patches and running every entry twice. A second boot that names a
 * DIFFERENT host is refused — that host receives a diagnostic and the running
 * runtime keeps its own; dispose the running runtime to boot with another.
 * Without `env.host` a second boot reads the same manifest, so it would pick
 * the same host and is answered silently.
 */
export function bootCrystalDocument(env: {
  readonly window: Window;
  readonly document: Document;
  readonly host?: BehaviorHostAdapter;
}): CrystalDocumentRuntime {
  const { window: win, document: doc } = env;
  const booted = win as unknown as { [BOOTED]?: BootedDocument };
  const existing = booted[BOOTED];
  if (existing) {
    if (env.host && env.host !== existing.host)
      env.host.report({
        entryId: '',
        nodeId: '',
        message:
          'a document runtime already runs in this window with another host; dispose it before booting with a new one',
      });
    return existing.runtime;
  }
  const manifest = parseJson(doc.getElementById(BEHAVIOR_MANIFEST_ELEMENT_ID));
  const entries = manifestEntries(manifest);
  const pages = readPages(doc, manifestPageNodes(manifest));
  const named = entries ? manifestHost(manifest) : null;
  const host =
    env.host ??
    (named === 'twin'
      ? createTwinHostAdapter(win)
      : named === 'standalone'
        ? createStandaloneHostAdapter(win, pages)
        : createConsoleHost());
  const visible = pages.find((page) => !page.main.hidden) ?? pages[0];
  if (visible?.model)
    try {
      installResponsiveHtmlPreview(visible.model, visible.main);
    } catch (error) {
      host.report({
        entryId: '',
        nodeId: '',
        message: `layout failed: ${errorMessage(error)}`,
      });
    }
  let behavior: BehaviorRuntime | null = null;
  const slots = win as unknown as { crystal?: unknown };
  if (entries) {
    const runtime = createBehaviorRuntime({ window: win, root: doc, host });
    behavior = runtime;
    slots.crystal = runtime.crystal;
    runtime.setEntries(entries);
    host.ready();
  }
  let disposed = false;
  const runtime: CrystalDocumentRuntime = {
    behavior,
    dispose() {
      if (disposed) return;
      disposed = true;
      behavior?.dispose();
      if (behavior) delete slots.crystal;
      host.dispose();
      if (booted[BOOTED]?.runtime === runtime) delete booted[BOOTED];
    },
  };
  booted[BOOTED] = { runtime, host };
  return runtime;
}
