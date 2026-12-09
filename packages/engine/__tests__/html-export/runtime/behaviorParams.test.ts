// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { serializeNodesToHtml, serializeTwin } from '../../../src/html-export';
import { behaviorParamsRule } from '../../../src/html-export/emitBehavior';
import {
  bootCrystalDocument,
  type CrystalDocumentRuntime,
} from '../../../src/html-export/runtime/boot';
import { parseHostToTwinMessage } from '../../../src/html-export/twin/bridgeMessages';
import {
  createBehaviorEntry,
  type BehaviorEntry,
  type BehaviorParam,
} from '../../../src/nodes/behavior';
import { createNode } from '../../../src/nodes/factory';
import type { BaseNode } from '../../../src/nodes/types';
import type { SceneGraph } from '../../../src/scene/SceneGraph';
import { createStandaloneSceneGraph } from '../../../src/testing';
import {
  loadDocument,
  manifestEntries,
  pageWindow,
  recordingHost,
} from './_dom';

const win = pageWindow();
let runtime: CrystalDocumentRuntime | null = null;

afterEach(() => {
  runtime?.dispose();
  runtime = null;
  document.documentElement.innerHTML = '<head></head><body></body>';
});

const lift: BehaviorParam = {
  key: 'lift',
  label: 'Lift',
  type: 'number',
  value: 2,
  unit: 'px',
  min: 0,
  max: 16,
};
const easing: BehaviorParam = {
  key: 'easing',
  label: 'Easing',
  type: 'select',
  value: 'ease-out',
  options: ['ease-out', 'linear'],
};
const glow: BehaviorParam = {
  key: 'glow',
  label: 'Glow',
  type: 'toggle',
  value: true,
};

function fixture(
  entries: readonly BehaviorEntry[],
  otherEntries: readonly BehaviorEntry[] = [],
) {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    transform: { x: 0, y: 0, width: 300, height: 200, rotation: 0 },
  });
  graph.addNode(root);
  const a = createNode('rect', { behavior: { entries } });
  graph.addNode(a, root.id);
  const b = createNode('rect', { behavior: { entries: otherEntries } });
  graph.addNode(b, root.id);
  return { graph, root, a, b };
}

function twin(graph: SceneGraph, root: BaseNode) {
  const result = serializeTwin(graph, root.id, {});
  if (!result.ok) throw new Error(result.error.kind);
  return result;
}

const behaviorCss = () =>
  document.querySelector('style[data-crystal-behavior]')!.textContent ?? '';

describe('behavior params in the HTML export', () => {
  it('declares each param of an enabled entry as a custom property on its body scope', () => {
    const entry = createBehaviorEntry({
      kind: 'hover',
      params: [lift, easing, glow],
      css: '&:hover{translate:0 calc(var(--lift) * -1)}',
    });
    const off = createBehaviorEntry({
      kind: 'hover',
      enabled: false,
      params: [{ ...lift, value: 9 }],
    });
    const { graph, root, a } = fixture([entry, off]);
    const result = serializeNodesToHtml(graph, [root.id], {});
    if (!result.ok) throw new Error(result.error.kind);
    const scope = `[data-crystal-id="${a.id}"]>.crystal-body`;
    expect(result.html).toContain(
      `${scope}{--lift:2px;--easing:ease-out;--glow:1}`,
    );
    expect(result.html).not.toContain('--lift:9px');
    // Params precede the entry's own CSS.
    expect(result.html.indexOf('--lift:2px')).toBeLessThan(
      result.html.indexOf('&:hover'),
    );
  });

  it('lets the later enabled entry win a shared key by emitting rules in entry order', () => {
    const first = createBehaviorEntry({ kind: 'hover', params: [lift] });
    const second = createBehaviorEntry({
      kind: 'press',
      params: [{ ...lift, value: 4 }],
    });
    const { graph, root } = fixture([first, second]);
    const { patch } = twin(graph, root);
    expect(patch.behaviorCss.indexOf('--lift:2px')).toBeLessThan(
      patch.behaviorCss.indexOf('--lift:4px'),
    );
  });

  it('never emits a param the validator rejects, nor declarations that escape the scope', () => {
    const hostile = {
      ...createBehaviorEntry({ kind: 'hover' }),
      params: [
        {
          ...easing,
          key: 'x',
          options: ['a} body{display:none'],
          value: 'a} body{display:none',
        },
        { key: 'y', label: 'Y', type: 'color', value: 'red;}*{color:red' },
        { ...lift, key: 'z;}x{', value: 1 },
        { ...easing, key: 'open', options: ['ease('], value: 'ease(' },
      ],
    } as unknown as BehaviorEntry;
    const { graph, root } = fixture([hostile]);
    const { patch } = twin(graph, root);
    expect(patch.behaviorCss).not.toMatch(/display:none|color:red|ease\(|z;/);
    // Defence in depth: an unbalanced value never forms a rule even if it got here.
    expect(
      behaviorParamsRule('n', [{ ...easing, value: 'ease(' } as BehaviorParam]),
    ).toBeNull();
  });

  it('carries typed params in the manifest only for entries that have them', () => {
    const withParams = createBehaviorEntry({
      kind: 'load',
      js: '',
      params: [lift, glow],
    });
    const plain = createBehaviorEntry({ kind: 'load', js: '' });
    const { graph, root } = fixture([withParams], [plain]);
    const { patch } = twin(graph, root);
    expect(
      patch.entries.find((e) => e.entryId === withParams.id)?.params,
    ).toEqual({
      lift: 2,
      glow: true,
    });
    expect('params' in patch.entries.find((e) => e.entryId === plain.id)!).toBe(
      false,
    );
  });
});

describe('crystal.params in the runtime', () => {
  function boot(graph: SceneGraph, root: BaseNode) {
    loadDocument(twin(graph, root).html);
    const host = recordingHost();
    runtime = bootCrystalDocument({ window: win, document, host });
    return host;
  }

  it('hands each entry its own frozen typed params', () => {
    win.__log = [];
    const entry = createBehaviorEntry({
      kind: 'load',
      params: [lift, easing, glow],
      js: 'window.__log.push([crystal.params.lift, crystal.params.easing, crystal.params.glow, Object.isFrozen(crystal.params)])',
    });
    const other = createBehaviorEntry({
      kind: 'load',
      js: 'window.__log.push(Object.keys(crystal.params).length)',
    });
    const { graph, root } = fixture([entry], [other]);
    const host = boot(graph, root);
    expect(
      manifestEntries().find((e) => e.entryId === entry.id)?.params,
    ).toEqual({
      lift: 2,
      easing: 'ease-out',
      glow: true,
    });
    expect(win.__log).toEqual(
      expect.arrayContaining([[2, 'ease-out', true, true], 0]),
    );
    expect(host.diagnostics).toEqual([]);
  });

  it('patches a changed param value into the CSS and re-runs only that entry, without a reload', () => {
    win.__log = [];
    const entry = createBehaviorEntry({
      kind: 'load',
      params: [lift],
      js: 'window.__log.push("a:" + crystal.params.lift)',
    });
    const other = createBehaviorEntry({
      kind: 'load',
      js: 'window.__log.push("b")',
    });
    const { graph, root, a, b } = fixture([entry], [other]);
    boot(graph, root);
    const elementA = document.querySelector(`[data-crystal-key="${a.id}"]`);
    const elementB = document.querySelector(`[data-crystal-key="${b.id}"]`);
    expect(behaviorCss()).toContain('--lift:2px');
    expect(win.__log).toEqual(expect.arrayContaining(['a:2', 'b']));
    win.__log = [];

    graph.updateComponent(a.id, 'behavior', {
      entries: [{ ...entry, params: [{ ...lift, value: 6 }] }],
    });
    const { patch } = twin(graph, root);
    // The patch crosses the host → twin bridge as it does in the editor.
    const parsed = parseHostToTwinMessage({ type: 'crystal:patch', patch });
    expect(parsed).not.toBeNull();
    runtime!.twin!.applyPatch(patch);

    expect(behaviorCss()).toContain('--lift:6px');
    expect(behaviorCss()).not.toContain('--lift:2px');
    expect(win.__log).toEqual(['a:6']);
    expect(document.querySelector(`[data-crystal-key="${a.id}"]`)).toBe(
      elementA,
    );
    expect(document.querySelector(`[data-crystal-key="${b.id}"]`)).toBe(
      elementB,
    );
  });
});

describe('twin bridge params', () => {
  it('rejects a patch whose entry params are malformed', () => {
    const entry = { entryId: 'e', nodeId: 'n', js: '', enabled: true };
    const patch = { bodyHtml: '', lookCss: '', behaviorCss: '', model: null };
    const send = (params: unknown) =>
      parseHostToTwinMessage({
        type: 'crystal:patch',
        patch: { ...patch, entries: [{ ...entry, params }] },
      });
    expect(send({ lift: 2, easing: 'ease-out', glow: false })).not.toBeNull();
    expect(send({ 'Bad Key': 1 })).toBeNull();
    expect(send({ lift: Number.POSITIVE_INFINITY })).toBeNull();
    expect(send({ lift: { nested: 1 } })).toBeNull();
    expect(send([1])).toBeNull();
  });
});
