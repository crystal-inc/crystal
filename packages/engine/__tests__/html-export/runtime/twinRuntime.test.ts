// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serializeTwin } from '../../../src/html-export';
import {
  bootCrystalDocument,
  type CrystalDocumentRuntime,
} from '../../../src/html-export/runtime/boot';
import type { TwinPatch } from '../../../src/html-export/twin/types';
import { createBehaviorEntry } from '../../../src/nodes/behavior';
import { createNode } from '../../../src/nodes/factory';
import type { BaseNode } from '../../../src/nodes/types';
import type { SceneGraph } from '../../../src/scene/SceneGraph';
import { createStandaloneSceneGraph } from '../../../src/testing';
import {
  fakePageTimers,
  loadDocument,
  pageWindow,
  recordingHost,
  type RecordingHost,
} from './_dom';

const win = pageWindow();
let runtime: CrystalDocumentRuntime | null = null;
let restoreTimers: (() => void) | null = null;

afterEach(() => {
  runtime?.dispose();
  runtime = null;
  restoreTimers?.();
  restoreTimers = null;
  vi.restoreAllMocks();
  document.documentElement.innerHTML = '<head></head><body></body>';
});

function twin(graph: SceneGraph, root: BaseNode) {
  const result = serializeTwin(graph, root.id, {});
  if (!result.ok) throw new Error(result.error.kind);
  return result;
}

function boot(graph: SceneGraph, root: BaseNode): RecordingHost {
  loadDocument(twin(graph, root).html);
  const host = recordingHost();
  runtime = bootCrystalDocument({ window: win, document, host });
  return host;
}

/** A `message` event built in the page window's realm, as a parent post would arrive. */
const message = (init: MessageEventInit): MessageEvent =>
  new (win as unknown as { MessageEvent: typeof MessageEvent }).MessageEvent(
    'message',
    init,
  );

const patchOf = (graph: SceneGraph, root: BaseNode): TwinPatch =>
  twin(graph, root).patch;
const keyed = (key: string) =>
  document.querySelector<HTMLElement>(`[data-crystal-key="${key}"]`)!;

function fixture(js?: string) {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    transform: { x: 0, y: 0, width: 300, height: 200, rotation: 0 },
  });
  graph.addNode(root);
  const a = createNode('rect', {
    behavior: {
      entries: js ? [createBehaviorEntry({ kind: 'load', js })] : [],
    },
  });
  graph.addNode(a, root.id);
  return { graph, root, a };
}

describe('installTwinRuntime (booted from a serialized twin)', () => {
  it('is installed for a twin document only', () => {
    const { graph, root } = fixture();
    boot(graph, root);
    expect(runtime!.twin).not.toBeNull();
  });

  it('applies a crystal:patch from the parent and ignores other sources', () => {
    win.__log = [];
    const { graph, root } = fixture();
    boot(graph, root);
    graph.addNode(createNode('rect'), root.id);
    const patch = patchOf(graph, root);
    expect(win.parent).toBe(win);
    win.dispatchEvent(
      message({
        data: { type: 'crystal:patch', patch },
        source: win,
      }),
    );
    expect(runtime!.twin!.stats.patches).toBe(1);
    win.dispatchEvent(
      message({
        data: { type: 'crystal:patch', patch },
        source: null,
      }),
    );
    win.dispatchEvent(
      message({
        data: { type: 'crystal:patch', patch: { ...patch, lookCss: 1 } },
        source: win,
      }),
    );
    expect(runtime!.twin!.stats.patches).toBe(1);
  });

  it('runs the cleanup of a deleted node entry holding a timer, with no error and no orphan timer', () => {
    restoreTimers = fakePageTimers();
    win.__log = [];
    const consoleError = vi.spyOn(console, 'error');
    const { graph, root, a } = fixture(
      'const id = setInterval(() => window.__log.push("tick"), 10); return () => { clearInterval(id); window.__log.push("clean"); }',
    );
    const host = boot(graph, root);
    graph.removeNode(a.id);
    runtime!.twin!.applyPatch(patchOf(graph, root));
    vi.advanceTimersByTime(100);
    expect(win.__log).toEqual(['clean']);
    expect(host.diagnostics).toEqual([]);
    expect(host.patchFailures).toEqual([]);
    expect(consoleError).not.toHaveBeenCalled();
    expect(keyed(a.id)).toBeNull();
  });

  it('runs an entry added with its node once the node is in the document', () => {
    win.__log = [];
    const { graph, root } = fixture();
    const host = boot(graph, root);
    const b = createNode('rect', {
      behavior: {
        entries: [
          createBehaviorEntry({
            kind: 'load',
            js: 'window.__log.push(el.parentElement.dataset.crystalKey)',
          }),
        ],
      },
    });
    graph.addNode(b, root.id);
    runtime!.twin!.applyPatch(patchOf(graph, root));
    expect(win.__log).toEqual([b.id]);
    expect(host.diagnostics).toEqual([]);
  });

  it('keeps an unchanged entry running across an edit', () => {
    win.__log = [];
    const { graph, root, a } = fixture('window.__log.push("run")');
    boot(graph, root);
    const element = keyed(a.id);
    graph.updateComponent(a.id, 'appearance', { opacity: 0.5 });
    runtime!.twin!.applyPatch(patchOf(graph, root));
    expect(win.__log).toEqual(['run']);
    expect(keyed(a.id)).toBe(element);
  });

  it('swaps the look sheet text only when it changed', () => {
    const { graph, root, a } = fixture();
    boot(graph, root);
    runtime!.twin!.applyPatch(patchOf(graph, root));
    expect(runtime!.twin!.stats.lookSwaps).toBe(0);
    expect(runtime!.twin!.stats.modelReplacements).toBe(0);
    graph.updateComponent(a.id, 'appearance', { opacity: 0.5 });
    const patch = patchOf(graph, root);
    runtime!.twin!.applyPatch(patch);
    expect(runtime!.twin!.stats.lookSwaps).toBe(1);
    expect(
      document.querySelector('style[data-crystal-look]')!.textContent,
    ).toBe(patch.lookCss);
  });

  it('replaces the layout model when geometry changed', () => {
    const { graph, root, a } = fixture();
    boot(graph, root);
    graph.updateComponent(a.id, 'transform', { width: 180 });
    runtime!.twin!.applyPatch(patchOf(graph, root));
    expect(runtime!.twin!.stats.modelReplacements).toBe(1);
    expect(keyed(a.id).style.width).toBe('180px');
  });

  it('resizes the root container on crystal:viewport', () => {
    const { graph, root } = fixture();
    boot(graph, root);
    win.dispatchEvent(
      message({
        data: { type: 'crystal:viewport', width: 393, height: 852 },
        source: win,
      }),
    );
    const main = document.querySelector('main')!;
    expect(main.style.width).toBe('393px');
    expect(main.style.minHeight).toBe('852px');
    expect(runtime!.twin!.stats.relayouts).toBe(1);
  });

  it('reports an unrecoverable patch through patchFailed and keeps the page interactive', () => {
    win.__log = [];
    const { graph, root, a } = fixture('window.__log.push("run")');
    const host = boot(graph, root);
    const before = document.querySelector('main')!.innerHTML;
    const patch = patchOf(graph, root);
    const node = new DOMParser()
      .parseFromString(patch.bodyHtml, 'text/html')
      .querySelector(`[data-crystal-key="${a.id}"]`)!.outerHTML;
    // Drops <main>'s keyed root and repeats a key.
    runtime!.twin!.applyPatch({ ...patch, bodyHtml: node + node });
    expect(host.patchFailures).toEqual([
      expect.stringContaining('duplicate key'),
    ]);
    expect(host.diagnostics).toEqual([]);
    expect(document.querySelector('main')!.innerHTML).toBe(before);
    expect(win.__log).toEqual(['run']);
    // Still takes the next good patch.
    graph.updateComponent(a.id, 'appearance', { opacity: 0.5 });
    runtime!.twin!.applyPatch(patchOf(graph, root));
    expect(host.patchFailures).toHaveLength(1);
    expect(runtime!.twin!.stats.lookSwaps).toBe(1);
  });

  it('stops listening once disposed', () => {
    const { graph, root } = fixture();
    boot(graph, root);
    const twinRuntime = runtime!.twin!;
    runtime!.dispose();
    runtime = null;
    win.dispatchEvent(
      message({
        data: { type: 'crystal:viewport', width: 10, height: 10 },
        source: win,
      }),
    );
    expect(twinRuntime.stats.relayouts).toBe(0);
  });
});
