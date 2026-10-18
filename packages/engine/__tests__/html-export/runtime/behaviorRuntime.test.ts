// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serializeNodesToHtml } from '../../../src/html-export';
import {
  createBehaviorRuntime,
  type BehaviorRuntime,
} from '../../../src/html-export/runtime/behaviorRuntime';
import { createInstanceNode, createNode } from '../../../src/nodes/factory';
import {
  createBehaviorEntry,
  type BehaviorEntry,
} from '../../../src/nodes/behavior';
import type { BaseNode } from '../../../src/nodes/types';
import { componentLayerId } from '../../../src/scene/componentIdentity';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '../../../src/testing';
import type { TwinBehaviorEntry } from '../../../src/html-export/twin/types';
import {
  bodyOf,
  fakePageTimers,
  loadDocument,
  manifestEntries,
  pageWindow,
  recordingHost,
  type RecordingHost,
} from './_dom';

const win = pageWindow();
let runtime: BehaviorRuntime | null = null;
let restoreTimers: (() => void) | null = null;
let host: RecordingHost;

beforeEach(() => {
  win.__log = [];
  host = recordingHost();
});
afterEach(() => {
  runtime?.dispose();
  runtime = null;
  restoreTimers?.();
  restoreTimers = null;
  delete win.crystal;
  document.documentElement.innerHTML = '<head></head><body></body>';
});

function start(): BehaviorRuntime {
  runtime = createBehaviorRuntime({ window: win, root: document, host });
  win.crystal = runtime.crystal;
  runtime.setEntries(manifestEntries());
  return runtime;
}

function load(entry: string) {
  return createBehaviorEntry({ kind: 'load', js: entry });
}

/** Root frame with one rect child per entry list. */
function plain(...perNode: BehaviorEntry[][]) {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame');
  graph.addNode(root);
  const nodes: BaseNode[] = perNode.map((entries) => {
    const node = createNode('rect', { behavior: { entries } });
    graph.addNode(node, root.id);
    return node;
  });
  const result = serializeNodesToHtml(graph, [root.id], {
    behavior: { host: 'standalone' },
  });
  if (!result.ok) throw new Error(result.error.kind);
  loadDocument(result.html);
  return nodes;
}

/** A component with a "button" and a "label" layer, placed twice. */
function instances(button: (labelId: string) => BehaviorEntry[]) {
  const graph = createStandaloneSceneGraph();
  const set = {
    ...createNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
  };
  const variant = {
    ...createNode('frame', { componentVariant: { coordinates: {} } }),
    id: 'variant',
  };
  const label = createNode('rect', {
    componentLayer: { id: componentLayerId('label-layer') },
  });
  const buttonLayer = createNode('rect', {
    componentLayer: { id: componentLayerId('button-layer') },
    behavior: { entries: button(label.id) },
  });
  graph.addNode(set);
  graph.addNode(variant, set.id);
  graph.addNode(buttonLayer, variant.id);
  graph.addNode(label, variant.id);
  const root = createNode('frame');
  graph.addNode(root);
  for (const x of [0, 120])
    graph.addNode(
      createInstanceNode({
        transform: { x, y: 0, width: 100, height: 100, rotation: 0 },
        componentSetId: set.id,
        variantId: variant.id,
      }),
      root.id,
    );
  const result = serializeNodesToHtml(graph, [root.id], {
    scene: { pageId: 'page', components: createTestComponentIndex(graph) },
    behavior: { host: 'standalone' },
  });
  if (!result.ok) throw new Error(result.error.kind);
  loadDocument(result.html);
  return { buttonLayer, label };
}

function keysOf(nodeId: string): string[] {
  return [
    ...document.querySelectorAll<HTMLElement>(
      `.crystal-node[data-crystal-id="${nodeId}"]`,
    ),
  ].map((node) => node.dataset.crystalKey!);
}

function twin(entry: BehaviorEntry): TwinBehaviorEntry {
  return manifestEntries().find((e) => e.entryId === entry.id)!;
}

describe('behavior runtime', () => {
  it('runs an entry once per occurrence with that occurrence body as el', () => {
    const { buttonLayer } = instances(() => [
      load('window.__log.push(el.parentElement.dataset.crystalKey)'),
    ]);
    const [key1, key2] = keysOf(buttonLayer.id);
    expect(key1).toBeDefined();
    start();
    expect(win.__log).toEqual([key1, key2]);
    expect(
      document.querySelector(`[data-crystal-key='${key1}'] > .crystal-body`),
    ).not.toBeNull();
  });

  it('resolves crystal.el to the nearest occurrence and crystal.els to all', () => {
    const { label } = instances((labelId) => [
      load(
        `window.__log.push(crystal.el(${JSON.stringify(labelId)}).parentElement.dataset.crystalKey, crystal.els(${JSON.stringify(labelId)}).length)`,
      ),
    ]);
    const [label1Key, label2Key] = keysOf(label.id);
    start();
    expect(win.__log).toEqual([label1Key, 2, label2Key, 2]);
  });

  it('isolates a throwing entry, reports it on that entry and keeps the page interactive', () => {
    const e1 = load('throw new Error("boom")');
    const e2 = load(
      'window.__log.push("e2"); el.addEventListener("click", () => window.__log.push("click"))',
    );
    const [n1, n2] = plain([e1], [e2]);
    start();
    expect(win.__log).toEqual(['e2']);
    expect(host.diagnostics).toContainEqual({
      entryId: e1.id,
      nodeId: n1!.id,
      message: expect.stringContaining('boom'),
    });
    bodyOf(n2!.id).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(win.__log).toEqual(['e2', 'click']);
  });

  it('reports an entry whose node has no element in the document', () => {
    plain([load('window.__log.push("here")')]);
    const rt = start();
    rt.setEntries([
      ...manifestEntries(),
      {
        entryId: 'ghost',
        nodeId: 'absent',
        js: 'window.__log.push("ghost")',
        enabled: true,
      },
    ]);
    expect(win.__log).not.toContain('ghost');
    expect(host.diagnostics).toContainEqual({
      entryId: 'ghost',
      nodeId: 'absent',
      message: 'no element for node "absent"',
    });
    expect(host.diagnostics).toHaveLength(1);
  });

  it('reports an entry that does not compile without stopping the others', () => {
    const e1 = load('if (');
    plain([e1], [load('window.__log.push("e2")')]);
    start();
    expect(host.diagnostics[0]).toMatchObject({
      entryId: e1.id,
      message: expect.stringMatching(/did not compile/),
    });
    expect(host.diagnostics).toHaveLength(1);
    expect(win.__log).toEqual(['e2']);
  });

  it('attributes an exception thrown later in a handler the entry registered', () => {
    const e1 = load(
      'el.addEventListener("click", () => { throw new Error("late") })',
    );
    const [n1] = plain([e1]);
    start();
    bodyOf(n1!.id).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(host.diagnostics).toContainEqual(
      expect.objectContaining({
        entryId: e1.id,
        nodeId: n1!.id,
        message: expect.stringContaining('late'),
      }),
    );
  });

  it('re-runs only a changed entry, after its cleanup', () => {
    const code = (id: string) =>
      `window.__log.push("run:" + ${JSON.stringify(id)}); return () => window.__log.push("clean:" + ${JSON.stringify(id)})`;
    const e1 = createBehaviorEntry({ kind: 'load' });
    const e2 = createBehaviorEntry({ kind: 'load' });
    plain([{ ...e1, js: code(e1.id) }], [{ ...e2, js: code(e2.id) }]);
    const rt = start();
    expect(win.__log).toEqual([`run:${e1.id}`, `run:${e2.id}`]);
    const e1Twin = twin(e1);
    rt.setEntries([{ ...e1Twin, js: e1Twin.js + ';1' }, twin(e2)]);
    expect(win.__log.slice(2)).toEqual([`clean:${e1.id}`, `run:${e1.id}`]);
    expect(rt.stats).toMatchObject({ compiles: 3, runs: 3, cleanups: 1 });
  });

  it('cleans up and releases timers when the element leaves, even without a returned cleanup', () => {
    restoreTimers = fakePageTimers();
    const e1 = load('setInterval(() => window.__log.push("tick"), 10)');
    const [n1] = plain([e1]);
    const rt = start();
    vi.advanceTimersByTime(10);
    expect(win.__log).toEqual(['tick']);
    win.__log.length = 0;
    const nodeElement = bodyOf(n1!.id).parentElement!;
    rt.releaseWithin(nodeElement);
    nodeElement.remove();
    rt.reconcileTargets();
    vi.advanceTimersByTime(100);
    expect(win.__log).toEqual([]);
  });

  it('attributes and releases top-level code of a body that escapes its wrapper', () => {
    restoreTimers = fakePageTimers();
    // Closes the function literal, runs at compile time, reopens a function.
    const e1 = load(
      '});\nsetInterval(() => { window.__log.push("tick"); throw new Error("escaped"); }, 10);\n(() => {',
    );
    plain([e1]);
    const rt = start();
    vi.advanceTimersByTime(10);
    expect(win.__log).toEqual(['tick']);
    expect(host.diagnostics).toContainEqual(
      expect.objectContaining({
        entryId: e1.id,
        message: expect.stringContaining('escaped'),
      }),
    );
    rt.setEntries([]);
    win.__log.length = 0;
    vi.advanceTimersByTime(100);
    expect(win.__log).toEqual([]);
  });

  it('removes the listeners of a binding that leaves', () => {
    const e1 = load(
      'document.addEventListener("keydown", () => window.__log.push("key"))',
    );
    const [n1] = plain([e1]);
    const rt = start();
    document.dispatchEvent(new KeyboardEvent('keydown'));
    expect(win.__log).toEqual(['key']);
    bodyOf(n1!.id).parentElement!.remove();
    rt.reconcileTargets();
    document.dispatchEvent(new KeyboardEvent('keydown'));
    expect(win.__log).toEqual(['key']);
  });

  it('passes the requesting entry to host.navigate, even from a later callback', () => {
    restoreTimers = fakePageTimers();
    const e1 = load('setTimeout(() => crystal.navigate("f2"), 10)');
    plain([e1]);
    start();
    vi.advanceTimersByTime(10);
    expect(host.navigations).toEqual([{ frameId: 'f2', entryId: e1.id }]);
    win.crystal!.navigate('f3');
    expect(host.navigations.at(-1)).toEqual({ frameId: 'f3', entryId: '' });
  });

  it('reports a crystal.el miss on the calling entry', () => {
    const e1 = load('crystal.el("nope")');
    const [n1] = plain([e1]);
    start();
    expect(host.diagnostics).toContainEqual({
      entryId: e1.id,
      nodeId: n1!.id,
      message: 'crystal.el("nope") found no element',
    });
  });

  it('truncates reported messages', () => {
    const e1 = createBehaviorEntry({ kind: 'load' });
    const [n1] = plain([
      {
        ...e1,
        js: `crystal.report(${JSON.stringify(e1.id)}, "x".repeat(2000))`,
      },
    ]);
    start();
    win.crystal!.report('', 'y'.repeat(2000));
    expect(host.diagnostics).toEqual([
      { entryId: e1.id, nodeId: n1!.id, message: 'x'.repeat(500) },
      { entryId: '', nodeId: '', message: 'y'.repeat(500) },
    ]);
  });

  it('removes and cleans up a disabled entry', () => {
    const e1 = load(
      'window.__log.push("run"); return () => window.__log.push("clean")',
    );
    plain([e1]);
    const rt = start();
    rt.setEntries([{ ...twin(e1), enabled: false }]);
    rt.reconcileTargets();
    expect(win.__log).toEqual(['run', 'clean']);
    expect(rt.stats).toMatchObject({ runs: 1, cleanups: 1 });
    expect(host.diagnostics).toEqual([]);
  });

  it('skips entries that are disabled in the manifest', () => {
    plain([
      createBehaviorEntry({
        kind: 'load',
        enabled: false,
        js: 'window.__log.push("off")',
      }),
      load('window.__log.push("on")'),
    ]);
    const rt = start();
    expect(win.__log).toEqual(['on']);
    expect(rt.stats.compiles).toBe(1);
  });

  it('restores the patched globals on dispose', () => {
    const before = win.setTimeout;
    plain([load('void 0')]);
    const rt = start();
    expect(win.setTimeout).not.toBe(before);
    rt.dispose();
    runtime = null;
    expect(win.setTimeout).toBe(before);
  });
});

/** A component whose variant ROOT carries `entries`, placed twice. */
function variantRootInstances(entries: BehaviorEntry[]) {
  const graph = createStandaloneSceneGraph();
  const set = {
    ...createNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
  };
  const variant = {
    ...createNode('frame', {
      componentVariant: { coordinates: {} },
      behavior: { entries },
    }),
    id: 'variant',
  };
  graph.addNode(set);
  graph.addNode(variant, set.id);
  const root = createNode('frame');
  graph.addNode(root);
  const instances = [0, 120].map((x) => {
    const instance = createInstanceNode({
      transform: { x, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    graph.addNode(instance, root.id);
    return instance;
  });
  const result = serializeNodesToHtml(graph, [root.id], {
    scene: { pageId: 'page', components: createTestComponentIndex(graph) },
    behavior: { host: 'standalone' },
  });
  if (!result.ok) throw new Error(result.error.kind);
  loadDocument(result.html);
  return instances.map((instance) => keysOf(instance.id)[0]!);
}

describe('behavior runtime — a variant root on every instance', () => {
  it('runs and cleans up the entry once per instance root, each with its own body', () => {
    const [key1, key2] = variantRootInstances([
      load(
        'const key = el.parentElement.dataset.crystalKey; window.__log.push(key); return () => window.__log.push("clean " + key);',
      ),
    ]);
    const rt = start();
    expect(win.__log).toEqual([key1, key2]);
    rt.dispose();
    runtime = null;
    expect(win.__log).toEqual([key1, key2, `clean ${key1}`, `clean ${key2}`]);
    expect(host.diagnostics).toEqual([]);
  });

  it('resolves crystal.el(variant) to the calling instance root', () => {
    const [key1, key2] = variantRootInstances([
      load(
        'window.__log.push(crystal.el("variant") === el, crystal.els("variant").length)',
      ),
    ]);
    expect(key1).not.toBe(key2);
    start();
    expect(win.__log).toEqual([true, 2, true, 2]);
  });

  it('matches every instance body with the scope selector of the variant CSS', () => {
    variantRootInstances([
      createBehaviorEntry({ kind: 'hover', css: '&:hover{scale:1.05}' }),
    ]);
    const sheet = document.querySelector(
      'style[data-crystal-behavior]',
    )!.textContent!;
    const selector = sheet.slice(0, sheet.indexOf('{'));
    expect(
      [...document.querySelectorAll(selector)].map(
        (body) => (body.parentElement as HTMLElement).dataset.crystalKey,
      ),
    ).toHaveLength(2);
  });
});
