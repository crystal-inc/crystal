// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serializeTwin } from '../../../src/html-export';
import {
  bootCrystalDocument,
  type CrystalDocumentRuntime,
} from '../../../src/html-export/runtime/boot';
import type { TwinPatch } from '../../../src/html-export/twin/types';
import type { ResponsivePreview } from '../../../src/html-export/responsiveRuntime';
import { createBehaviorRuntime } from '../../../src/html-export/runtime/behaviorRuntime';
import { installTwinRuntime } from '../../../src/html-export/runtime/twinRuntime';
import { createBehaviorEntry } from '../../../src/nodes/behavior';
import { createNode } from '../../../src/nodes/factory';
import type { BaseNode } from '../../../src/nodes/types';
import type { SceneGraph } from '../../../src/scene/SceneGraph';
import { createStandaloneSceneGraph } from '../../../src/testing';
import { createStandaloneTextFragment } from '../../../src/nodes/text/textDocFragment';

function textDoc(text: string) {
  return createStandaloneTextFragment({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });
}
import {
  fakePageTimers,
  loadDocument,
  manifestEntries,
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
    expect(main.style.width).toBe('100%');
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

  it('rebinds an entry whose behavior HTML alone changed, and leaves other nodes alone', () => {
    win.__log = [];
    const { graph, root } = fixture();
    const js =
      'const b = el.querySelector("button"); const on = () => window.__log.push("click:" + b.textContent); b.addEventListener("click", on); return () => b.removeEventListener("click", on);';
    const entry = createBehaviorEntry({
      kind: 'load',
      html: '<button>one</button>',
      js,
    });
    const b = createNode('rect', { behavior: { entries: [entry] } });
    const c = createNode('rect', {
      behavior: {
        entries: [
          createBehaviorEntry({
            kind: 'load',
            js: 'window.__log.push("c-run")',
          }),
        ],
      },
    });
    graph.addNode(b, root.id);
    graph.addNode(c, root.id);
    const host = boot(graph, root);
    graph.updateComponent(b.id, 'behavior', {
      entries: [{ ...entry, html: '<button>two</button>' }],
    });
    runtime!.twin!.applyPatch(patchOf(graph, root));
    keyed(b.id).querySelector('button')!.click();
    expect(win.__log).toEqual(['c-run', 'click:two']);
    // A colour-only change replaces only b's paint layer: nothing re-runs.
    graph.updateCollectionItem(
      b.id,
      'fills',
      graph.ensureCollectionItemId(b.id, 'fills', 0)!,
      {
        visible: true,
        opacity: 1,
        paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      },
    );
    runtime!.twin!.applyPatch(patchOf(graph, root));
    keyed(b.id).querySelector('button')!.click();
    expect(win.__log).toEqual(['c-run', 'click:two', 'click:two']);
    expect(host.diagnostics).toEqual([]);
  });

  it('keeps going after a patch that fails past the morph: the next patch reverting it lands and entries run', () => {
    win.__log = [];
    const { graph, root, a } = fixture('window.__log.push("v1")');
    const original = twin(graph, root);
    loadDocument(original.html);
    const host = recordingHost();
    const behavior = createBehaviorRuntime({
      window: win,
      root: document,
      host,
    });
    const main = document.querySelector('main')!;
    const previous = main.cloneNode(true) as HTMLElement;
    behavior.setEntries(manifestEntries());
    let failures = 1;
    const responsive = {
      replaceModel: vi.fn(() => {
        if (failures-- > 0) throw new Error('layout broke');
      }),
      relayout: vi.fn(),
      // Geometry changed: never adoptable as a paint-only model.
      replacePaint: vi.fn(() => null),
      repaint: vi.fn(),
      stats: { layouts: 0 },
      dispose: vi.fn(),
    } as unknown as ResponsivePreview;
    const twinRuntime = installTwinRuntime({
      window: win,
      document,
      main,
      responsive,
      behavior,
      host,
      initial: {
        lookCss: original.patch.lookCss,
        behaviorCss: original.patch.behaviorCss,
        model: original.patch.model,
        entries: original.patch.entries,
      },
      previous,
    });
    const paintOf = () =>
      keyed(a.id).querySelector('.crystal-paint')!.outerHTML;
    const originalPaint = paintOf();
    const [entry] = graph.getNode(a.id)!.components.behavior!.entries;
    const originalFill = graph.getNode(a.id)!.components.fills!.fills[0]!;
    // A colour, a size (new model) and new entry code at once.
    graph.updateCollectionItem(
      a.id,
      'fills',
      graph.ensureCollectionItemId(a.id, 'fills', 0)!,
      {
        visible: true,
        opacity: 1,
        paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      },
    );
    graph.updateComponent(a.id, 'transform', { width: 150 });
    graph.updateComponent(a.id, 'behavior', {
      entries: [{ ...entry!, js: 'window.__log.push("v2")' }],
    });
    twinRuntime.applyPatch(patchOf(graph, root));
    expect(host.patchFailures).toEqual(['layout broke']);
    expect(paintOf()).not.toBe(originalPaint);
    expect(win.__log).toEqual(['v1', 'v2']);
    // Revert everything: the baseline is the failed patch, so it all lands.
    graph.updateCollectionItem(
      a.id,
      'fills',
      graph.ensureCollectionItemId(a.id, 'fills', 0)!,
      originalFill,
    );
    graph.updateComponent(a.id, 'transform', { width: 100 });
    graph.updateComponent(a.id, 'behavior', { entries: [entry!] });
    const reverted = patchOf(graph, root);
    twinRuntime.applyPatch(reverted);
    expect(host.patchFailures).toHaveLength(1);
    expect(paintOf()).toBe(originalPaint);
    expect(win.__log.at(-1)).toBe('v1');
    // The failed replacement may have bound its model before throwing, so
    // the preview's model is unknown: the reverted model is replaced again
    // rather than trusted as the one last applied.
    expect(responsive.replaceModel).toHaveBeenCalledTimes(2);
    expect(responsive.replaceModel).toHaveBeenLastCalledWith(reverted.model);
    expect(responsive.repaint).not.toHaveBeenCalled();
    expect(host.diagnostics).toEqual([]);
    twinRuntime.dispose();
    behavior.dispose();
  });

  it('queues a patch delivered while one is applying and keeps only the latest', () => {
    const { graph, root, a } = fixture();
    boot(graph, root);
    graph.updateComponent(a.id, 'behavior', {
      entries: [
        createBehaviorEntry({
          kind: 'load',
          js: 'window.__reenter && window.__reenter()',
        }),
      ],
    });
    const reentrant = patchOf(graph, root);
    graph.updateComponent(a.id, 'appearance', { opacity: 0.5 });
    const third = patchOf(graph, root);
    graph.updateComponent(a.id, 'appearance', { opacity: 0.25 });
    const fourth = patchOf(graph, root);
    const slots = win as unknown as { __reenter?: () => void };
    slots.__reenter = () => {
      slots.__reenter = undefined;
      runtime!.twin!.applyPatch(third);
      runtime!.twin!.applyPatch(fourth);
      // Nothing of the queued patches has landed while this entry runs.
      expect(runtime!.twin!.stats.patches).toBe(1);
    };
    runtime!.twin!.applyPatch(reentrant);
    expect(runtime!.twin!.stats.patches).toBe(2);
    expect(
      document.querySelector('style[data-crystal-look]')!.textContent,
    ).toBe(fourth.lookCss);
  });

  it('keeps a running entry through a colour change of its own node: no cleanup, state kept', () => {
    restoreTimers = fakePageTimers();
    win.__log = [];
    const { graph, root, a } = fixture(
      'let ticks = 0; const id = setInterval(() => { ticks++; el.dataset.ticks = String(ticks); }, 10); return () => { clearInterval(id); window.__log.push("clean"); }',
    );
    boot(graph, root);
    const body = keyed(a.id).querySelector<HTMLElement>('.crystal-body')!;
    vi.advanceTimersByTime(50);
    expect(body.dataset.ticks).toBe('5');
    graph.updateCollectionItem(
      a.id,
      'fills',
      graph.ensureCollectionItemId(a.id, 'fills', 0)!,
      {
        visible: true,
        opacity: 1,
        paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      },
    );
    runtime!.twin!.applyPatch(patchOf(graph, root));
    vi.advanceTimersByTime(30);
    expect(win.__log).toEqual([]);
    expect(runtime!.behavior!.stats.cleanups).toBe(0);
    expect(body.dataset.ticks).toBe('8');
    expect(keyed(a.id).querySelector('.crystal-body')).toBe(body);
  });

  it('re-runs the entries of a node whose text changed', () => {
    win.__log = [];
    const { graph, root } = fixture();
    const text = createNode('text', {
      text: { ...createNode('text').components.text!, doc: textDoc('Hello') },
      behavior: {
        entries: [
          createBehaviorEntry({
            kind: 'load',
            js: 'window.__log.push("run:" + el.querySelector(".crystal-text").textContent); return () => window.__log.push("clean");',
          }),
        ],
      },
    });
    graph.addNode(text, root.id);
    boot(graph, root);
    graph.updateComponent(text.id, 'text', { doc: textDoc('Bye') });
    runtime!.twin!.applyPatch(patchOf(graph, root));
    expect(win.__log).toEqual(['run:Hello', 'clean', 'run:Bye']);
  });
});
