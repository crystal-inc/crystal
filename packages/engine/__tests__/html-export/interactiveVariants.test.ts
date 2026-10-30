// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createNode, createInstanceNode } from '../../src/nodes/factory';
import { createBehaviorEntry } from '../../src/nodes/behavior';
import { cloneNode } from '../../src/nodes/clone';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '../../src/testing';
import { componentLayerId } from '../../src/scene/componentIdentity';
import {
  encodeNativeSceneSnapshot,
  decodeNativeSceneSnapshot,
  parseNativeSceneSnapshot,
} from '../../src/serialization';
import { serializeNodesToHtml, serializeTwin } from '../../src/html-export';
import {
  bootCrystalDocument,
  type CrystalDocumentRuntime,
} from '../../src/html-export/runtime/boot';
import { loadDocument, pageWindow, recordingHost } from './runtime/_dom';

function fixture(interactive = true) {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', { transform: { width: 600, height: 400 } });
  graph.addNode(root);
  const set = {
    ...createNode('frame', {
      componentSet: { defaultVariantId: 'first', variantAxes: [] },
    }),
    id: 'family',
  };
  graph.addNode(set);
  for (const [id, size] of [
    ['first', 100],
    ['second', 200],
  ] as const) {
    graph.addNode(
      {
        ...createNode('frame', {
          componentVariant: { coordinates: {} },
          transform: { width: size, height: size },
        }),
        id,
      },
      set.id,
    );
    graph.addNode(
      {
        ...createNode('rect', {
          componentLayer: { id: componentLayerId('shared') },
        }),
        id: `${id}-child`,
        name: `${id}-content`,
      },
      id,
    );
  }
  for (const id of ['one', 'two']) {
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: 'first',
      transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
    });
    instance.id = id;
    if (interactive) instance.components.instance!.interactiveVariants = true;
    graph.addNode(instance, root.id);
  }
  const options = {
    scene: { pageId: 'page', components: createTestComponentIndex(graph) },
  };
  const twin = () => {
    const result = serializeTwin(graph, root.id, options);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result;
  };
  return { graph, root, options, twin };
}

let runtime: CrystalDocumentRuntime | null = null;
afterEach(() => {
  runtime?.dispose();
  runtime = null;
  document.documentElement.innerHTML = '<head></head><body></body>';
});

function variants(instanceId: string) {
  const owner = [
    ...document.querySelectorAll<HTMLElement>('[data-crystal-initial-variant]'),
  ].find((el) => el.dataset.crystalId === instanceId)!;
  return [...owner.querySelectorAll<HTMLElement>('[data-crystal-variant-id]')];
}

describe('interactive instance variants', () => {
  it('persists the opt-in through scene writes, snapshot copy and duplication and rejects malformed flags', () => {
    const { graph } = fixture();
    expect(graph.getNode('one')?.components.instance).toHaveProperty(
      'interactiveVariants',
      true,
    );
    const snapshot = encodeNativeSceneSnapshot(graph, ['one']);
    const decoded = decodeNativeSceneSnapshot(snapshot);
    expect(decoded.getNode('one')?.components.instance).toHaveProperty(
      'interactiveVariants',
      true,
    );
    expect(
      cloneNode(decoded.getNode('one')!, 'independent').components.instance,
    ).toHaveProperty('interactiveVariants', true);
    const invalid = structuredClone(snapshot);
    const source = invalid.nodes.find((node) => node.id === 'one')!;
    Object.assign(source.components.instance!, { interactiveVariants: 'yes' });
    expect(() => parseNativeSceneSnapshot(invalid)).toThrow(
      /interactiveVariants/,
    );
  });

  it('exports all opt-in alternatives, charges them to the existing node budget and leaves ordinary instances alone', () => {
    const { graph, root, options, twin } = fixture();
    loadDocument(twin().html);
    expect(
      variants('one').map((el) => [el.dataset.crystalVariantId, el.hidden]),
    ).toEqual([
      ['first', false],
      ['second', true],
    ]);
    expect(
      variants('one').map((el) => [el.style.width, el.style.height]),
    ).toEqual([
      ['100px', '100px'],
      ['100px', '100px'],
    ]);
    const keys = [...document.querySelectorAll('[data-crystal-key]')].map(
      (el) => el.getAttribute('data-crystal-key'),
    );
    expect(new Set(keys).size).toBe(keys.length);
    expect(
      serializeNodesToHtml(graph, [root.id], { ...options, maxNodes: 7 }).ok,
    ).toBe(false);
    const ordinary = fixture(false);
    expect(
      serializeNodesToHtml(ordinary.graph, [ordinary.root.id], {
        ...ordinary.options,
        maxNodes: 7,
      }).ok,
    ).toBe(true);
    loadDocument(ordinary.twin().html);
    expect(document.querySelectorAll('[data-crystal-variant-id]')).toHaveLength(
      0,
    );
    expect(
      document.querySelector('[data-crystal-name="second-content"]'),
    ).toBeNull();
  });

  it('switches two instances independently, fails safely and preserves local state across patches until the authored variant changes', () => {
    const { graph, root, twin } = fixture();
    const host = recordingHost();
    loadDocument(twin().html);
    runtime = bootCrystalDocument({ window: pageWindow(), document, host });
    const api = runtime.behavior!.crystal;
    expect(api).toHaveProperty('setVariant');
    const switchVariant = api.setVariant;
    expect(switchVariant('one', 'second')).toBe(true);
    expect(variants('one').map((el) => el.hidden)).toEqual([true, false]);
    expect(variants('two').map((el) => el.hidden)).toEqual([false, true]);
    expect(switchVariant('missing', 'second')).toBe(false);
    expect(switchVariant(root.id, 'second')).toBe(false);
    expect(switchVariant('one', 'unrelated')).toBe(false);
    expect(variants('one').map((el) => el.hidden)).toEqual([true, false]);
    expect(graph.getNode('one')?.components.instance?.variantId).toBe('first');
    runtime.twin!.applyPatch(twin().patch);
    expect(variants('one').map((el) => el.hidden)).toEqual([true, false]);
    graph.updateComponent('one', 'instance', { variantId: 'second' });
    runtime.twin!.applyPatch(twin().patch);
    expect(variants('one').map((el) => el.hidden)).toEqual([true, false]);
    expect(switchVariant('one', 'first')).toBe(true);
    graph.updateComponent('one', 'instance', { variantId: 'first' });
    runtime.twin!.applyPatch(twin().patch);
    expect(variants('one').map((el) => el.hidden)).toEqual([false, true]);
    expect(host.patchFailures).toEqual([]);
    runtime.dispose();
    expect(switchVariant('one', 'second')).toBe(false);
  });

  it('binds only the active variant, scopes behavior lookups per instance and cleans up switched and removed occurrences', () => {
    const { graph, twin } = fixture();
    const win = pageWindow();
    win.__log = [];
    for (const id of ['first', 'second']) {
      graph.updateComponent(id, 'behavior', {
        entries: [
          createBehaviorEntry({
            kind: 'load',
            js: `const child = crystal.el(${JSON.stringify(id + '-child')});
const owner = el.closest('[data-crystal-initial-variant]').dataset.crystalId;
window.__log.push('start:${id}:' + owner);
const click = () => window.__log.push('click:${id}:' + owner);
child.addEventListener('click', click);
return () => { window.__log.push('stop:${id}:' + owner); child.removeEventListener('click', click); };`,
          }),
        ],
      });
    }
    loadDocument(twin().html);
    const host = recordingHost();
    runtime = bootCrystalDocument({ window: win, document, host });
    expect(win.__log).toEqual(['start:first:one', 'start:first:two']);
    const firstOne = runtime.behavior!.crystal.els('first-child')[0]!;
    expect(runtime.behavior!.crystal.setVariant('one', 'second')).toBe(true);
    expect(win.__log).toEqual([
      'start:first:one',
      'start:first:two',
      'stop:first:one',
      'start:second:one',
    ]);
    expect(runtime.behavior!.crystal.els('first-child')).toHaveLength(1);
    expect(runtime.behavior!.crystal.els('second-child')).toHaveLength(1);
    firstOne.click();
    expect(win.__log).toHaveLength(4);
    runtime.behavior!.crystal.els('second-child')[0]!.click();
    expect(win.__log.at(-1)).toBe('click:second:one');
    const beforePatch = [...win.__log];
    runtime.twin!.applyPatch(twin().patch);
    expect(win.__log).toEqual(beforePatch);
    graph.removeNode('one');
    runtime.twin!.applyPatch(twin().patch);
    expect(win.__log.at(-1)).toBe('stop:second:one');
    expect(runtime.behavior!.crystal.setVariant('one', 'first')).toBe(false);
    runtime.dispose();
    expect(win.__log.at(-1)).toBe('stop:first:two');
    expect(host.diagnostics).toEqual([]);
    expect(host.patchFailures).toEqual([]);
  });
  it('cleans an entry that switches its own variant during its first run', () => {
    const { graph, twin } = fixture();
    const win = pageWindow();
    win.__log = [];
    graph.updateComponent('first', 'behavior', {
      entries: [
        createBehaviorEntry({
          kind: 'load',
          js: `
const owner = el.closest('[data-crystal-initial-variant]').dataset.crystalId;
crystal.setVariant(owner, 'second');
window.addEventListener('click', () => window.__log.push('stale:' + owner));
window.__log.push('ran:' + owner);
return () => window.__log.push('stop:' + owner);`,
        }),
      ],
    });
    loadDocument(twin().html);
    runtime = bootCrystalDocument({
      window: win,
      document,
      host: recordingHost(),
    });
    expect([...win.__log].sort()).toEqual([
      'ran:one',
      'ran:two',
      'stop:one',
      'stop:two',
    ]);
    win.dispatchEvent(new Event('click'));
    expect(win.__log).toHaveLength(4);
  });
  it('resolves control lookups from each stable instance behavior within its own active variant', () => {
    const { graph, twin } = fixture();
    for (const id of ['one', 'two'])
      graph.updateComponent(id, 'behavior', {
        entries: [
          createBehaviorEntry({
            kind: 'load',
            js: `crystal.el('first-child').dataset.controller = el.parentElement.dataset.crystalId;`,
          }),
        ],
      });
    loadDocument(twin().html);
    runtime = bootCrystalDocument({
      window: pageWindow(),
      document,
      host: recordingHost(),
    });
    expect(
      runtime
        .behavior!.crystal.els('first-child')
        .map((body) => body.dataset.controller),
    ).toEqual(['one', 'two']);
  });
  it('keeps an instance root behavior override isolated from inherited variant scripts and CSS', () => {
    const { graph, twin } = fixture();
    graph.updateComponent('first', 'behavior', {
      entries: [
        createBehaviorEntry({
          kind: 'load',
          js: 'el.dataset.inherited = "yes";',
          css: 'opacity:0.5',
        }),
      ],
    });
    graph.updateComponent('one', 'behavior', {
      entries: [
        createBehaviorEntry({ kind: 'load', js: 'el.dataset.own = "yes";' }),
      ],
    });
    loadDocument(twin().html);
    runtime = bootCrystalDocument({
      window: pageWindow(),
      document,
      host: recordingHost(),
    });
    const overridden = variants('one')[0]!.firstElementChild as HTMLElement;
    const inherited = variants('two')[0]!.firstElementChild as HTMLElement;
    expect(overridden.dataset.inherited).toBeUndefined();
    expect(inherited.dataset.inherited).toBe('yes');
    expect(getComputedStyle(overridden).opacity).not.toBe('0.5');
    expect(getComputedStyle(inherited).opacity).toBe('0.5');
    expect(runtime.behavior!.crystal.el('one')?.dataset.own).toBe('yes');
  });
});
