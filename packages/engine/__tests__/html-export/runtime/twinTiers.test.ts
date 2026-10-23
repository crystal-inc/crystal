// @vitest-environment jsdom
import { uniformValue } from '@repo/shared';
import type { Effect, Stroke } from '@repo/paint';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serializeTwin } from '../../../src/html-export';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '../../../src/layout/defaults';
import {
  createResponsivePreview,
  type ResponsivePreview,
} from '../../../src/html-export/responsiveRuntime';
import {
  createBehaviorRuntime,
  type BehaviorRuntime,
} from '../../../src/html-export/runtime/behaviorRuntime';
import {
  installTwinRuntime,
  type TwinRuntime,
} from '../../../src/html-export/runtime/twinRuntime';
import type { TwinPatch } from '../../../src/html-export/twin/types';
import { createBehaviorEntry } from '../../../src/nodes/behavior';
import { createNode } from '../../../src/nodes/factory';
import { createStandaloneTextFragment } from '../../../src/nodes/text/textDocFragment';
import type { BaseNode } from '../../../src/nodes/types';
import type { SceneGraph } from '../../../src/scene/SceneGraph';
import { createStandaloneSceneGraph } from '../../../src/testing';
import {
  bodyOf,
  loadDocument,
  manifestEntries,
  pageWindow,
  recordingHost,
  type RecordingHost,
} from './_dom';

/**
 * Regression pins for the three patch tiers of the live twin, read off DOM
 * mutation records, the responsive preview's layout count and the behavior
 * runtime's compile/run/cleanup counters:
 *
 * 1. paint-only (fill, stroke, effect, opacity, radius): only that node's
 *    paint markup or the look sheet changes, no layout pass, no entry re-runs;
 * 2. structure (a node added): unchanged keyed elements keep their identity,
 *    the model is replaced once and solved once;
 * 3. behavior (an entry's code): exactly that entry is cleaned up and re-run.
 *
 * The runtime is composed exactly as `bootCrystalDocument` composes a twin,
 * because the booted runtime does not expose its responsive preview.
 */

type TierWindow = Window & {
  __runs?: Record<string, number>;
  __cleanups?: Record<string, number>;
};
const win = pageWindow() as unknown as TierWindow;

interface Booted {
  readonly preview: ResponsivePreview;
  readonly behavior: BehaviorRuntime;
  readonly twin: TwinRuntime;
  readonly host: RecordingHost;
  readonly observer: MutationObserver;
}
let booted: Booted | null = null;

beforeEach(() => {
  win.__runs = {};
  win.__cleanups = {};
});

afterEach(() => {
  if (booted) {
    booted.observer.disconnect();
    booted.twin.dispose();
    booted.preview.dispose();
    booted.behavior.dispose();
  }
  booted = null;
  delete win.__runs;
  delete win.__cleanups;
  document.documentElement.innerHTML = '<head></head><body></body>';
});

function textDoc(text: string) {
  return createStandaloneTextFragment({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });
}

/** Counts its own runs and cleanups under `id` in the page window. */
const countingJs = (id: string): string =>
  `window.__runs[${JSON.stringify(id)}]=(window.__runs[${JSON.stringify(id)}]??0)+1; return () => { window.__cleanups[${JSON.stringify(id)}]=(window.__cleanups[${JSON.stringify(id)}]??0)+1 }`;

function countingEntry() {
  const entry = createBehaviorEntry({ kind: 'load', js: '' });
  return { ...entry, js: countingJs(entry.id) };
}

const STROKE: Stroke = {
  paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
  weight: uniformValue(1),
  opacity: 1,
  position: 'inside',
  visible: true,
};
const SHADOW: Effect = {
  type: 'dropShadow',
  visible: true,
  color: { r: 0, g: 0, b: 0, a: 0.25 },
  offset: { x: 0, y: 2 },
  radius: 4,
  spread: 0,
};

/** Root auto-layout column → cards A and B (rects) and a text T. */
function fixture() {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    transform: { x: 0, y: 0, width: 300, height: 400, rotation: 0 },
    children: {
      clipContent: false,
      flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: 'vertical' },
    },
  });
  graph.addNode(root);
  const e1 = countingEntry();
  const e2 = countingEntry();
  const card = (entry: ReturnType<typeof countingEntry>) =>
    createNode('rect', {
      transform: { x: 0, y: 0, width: 120, height: 60, rotation: 0 },
      strokes: { strokes: [STROKE] },
      effects: { effects: [SHADOW] },
      cornerRadius: { cornerRadius: uniformValue(8) },
      behavior: { entries: [entry] },
    });
  const a = card(e1);
  const b = card(e2);
  const t = createNode('text', {
    text: { ...createNode('text').components.text!, doc: textDoc('Hello') },
  });
  graph.addNode(a, root.id);
  graph.addNode(b, root.id);
  graph.addNode(t, root.id);
  return { graph, root, a, b, t, e1, e2 };
}

function serialize(graph: SceneGraph, root: BaseNode) {
  const result = serializeTwin(graph, root.id, {});
  if (!result.ok) throw new Error(result.error.kind);
  return result;
}

const patchOf = (graph: SceneGraph, root: BaseNode): TwinPatch =>
  serialize(graph, root).patch;

/** Loads the twin and boots it the way `bootCrystalDocument` does. */
function boot(graph: SceneGraph, root: BaseNode, width = 0): Booted {
  const original = serialize(graph, root);
  loadDocument(original.html);
  const main = document.querySelector<HTMLElement>('main')!;
  // jsdom lays nothing out: the viewport width the solver reads is stubbed.
  Object.defineProperty(main, 'clientWidth', {
    configurable: true,
    value: width,
  });
  const previous = main.cloneNode(true) as HTMLElement;
  const host = recordingHost();
  const preview = createResponsivePreview(win, main, original.patch.model!);
  const behavior = createBehaviorRuntime({
    window: win,
    root: document,
    host,
  });
  behavior.setEntries(manifestEntries());
  const twin = installTwinRuntime({
    window: win,
    document,
    main,
    responsive: preview,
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
  const observer = new MutationObserver(() => {});
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  booted = { preview, behavior, twin, host, observer };
  return booted;
}

/** Applies `patch` and returns exactly the DOM mutations it made. */
function applyAndRecord(patch: TwinPatch): MutationRecord[] {
  const { observer, twin } = booted!;
  observer.takeRecords();
  twin.applyPatch(patch);
  return observer.takeRecords();
}

const keyed = (key: string) =>
  document.querySelector<HTMLElement>(`[data-crystal-key="${key}"]`);

/** The key of the nearest keyed element at or above `node`. */
function keyedAncestor(node: Node): string | null {
  let current: Node | null = node;
  while (current) {
    if (current instanceof Element && current.hasAttribute('data-crystal-key'))
      return current.getAttribute('data-crystal-key');
    current = current.parentNode;
  }
  return null;
}

describe('twin patch tiers', () => {
  it('tier 1: a fill change mutates only that node body and runs no layout pass', () => {
    const { graph, root, a } = fixture();
    const { preview, twin, behavior, host } = boot(graph, root);
    graph.updateCollectionItem(a.id, 'fills', graph.ensureCollectionItemId(a.id, 'fills', 0)!, {
      visible: true,
      opacity: 1,
      paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    });
    const layouts = preview.stats.layouts;
    const { runs, cleanups } = behavior.stats;
    const records = applyAndRecord(patchOf(graph, root));
    expect(records.length).toBeGreaterThan(0);
    for (const r of records) expect(keyedAncestor(r.target)).toBe(a.id);
    expect(records.every((r) => bodyOf(a.id).contains(r.target))).toBe(true);
    expect(preview.stats.layouts).toBe(layouts);
    expect(twin.stats).toMatchObject({
      modelReplacements: 0,
      relayouts: 0,
      lookSwaps: 0,
    });
    // Paint-only: the node's running entry is neither cleaned up nor re-run.
    expect(behavior.stats).toMatchObject({ runs, cleanups });
    expect(win.__cleanups).toEqual({});
    expect(host.patchFailures).toEqual([]);
  });

  const edits: Record<string, (graph: SceneGraph, id: string) => void> = {
    'stroke weight': (graph, id) =>
      graph.updateCollectionItem(id, 'strokes', graph.ensureCollectionItemId(id, 'strokes', 0)!, {
        weight: uniformValue(3),
      }),
    'drop shadow radius': (graph, id) =>
      graph.updateCollectionItem(id, 'effects', graph.ensureCollectionItemId(id, 'effects', 0)!, { radius: 12 }),
    'corner radius': (graph, id) =>
      graph.updateComponent(id, 'cornerRadius', {
        cornerRadius: uniformValue(20),
      }),
  };

  it.each(Object.keys(edits))(
    'tier 1: a %s change runs no layout pass',
    (edit) => {
      const { graph, root, a } = fixture();
      const { preview, twin, behavior, host } = boot(graph, root);
      const before = patchOf(graph, root);
      edits[edit]!(graph, a.id);
      const after = patchOf(graph, root);
      // The edit reached the patch: paint markup or the look sheet changed.
      expect(
        after.bodyHtml !== before.bodyHtml || after.lookCss !== before.lookCss,
      ).toBe(true);
      const layouts = preview.stats.layouts;
      const { runs, cleanups } = behavior.stats;
      const records = applyAndRecord(after);
      const lookStyle = document.querySelector('style[data-crystal-look]')!;
      expect(records.length).toBeGreaterThan(0);
      // Only A's own markup and the look sheet are written.
      for (const r of records)
        expect(
          keyedAncestor(r.target) === a.id || lookStyle.contains(r.target),
        ).toBe(true);
      expect(preview.stats.layouts).toBe(layouts);
      expect(twin.stats).toMatchObject({ modelReplacements: 0, relayouts: 0 });
      expect(behavior.stats).toMatchObject({ runs, cleanups });
      expect(host.patchFailures).toEqual([]);
    },
  );

  it('tier 1: a corner radius change writes the new radius on A alone', () => {
    const { graph, root, a, b } = fixture();
    boot(graph, root);
    const radiusOf = (id: string) =>
      keyed(id)!.style.getPropertyValue('--crystal-radius');
    const rxOf = (id: string) =>
      [...keyed(id)!.querySelectorAll('svg.crystal-paint rect')].map((rect) =>
        rect.getAttribute('rx'),
      );
    expect(radiusOf(b.id)).toBe('8px 8px 8px 8px');
    const bMarkup = keyed(b.id)!.outerHTML;
    graph.updateComponent(a.id, 'cornerRadius', {
      cornerRadius: uniformValue(20),
    });
    const records = applyAndRecord(patchOf(graph, root));
    expect(radiusOf(a.id)).toBe('20px 20px 20px 20px');
    expect(rxOf(a.id).length).toBeGreaterThan(0);
    expect(rxOf(a.id).every((rx) => rx === '20')).toBe(true);
    expect(keyed(b.id)!.outerHTML).toBe(bMarkup);
    expect(records.some((r) => keyedAncestor(r.target) === b.id)).toBe(false);
  });

  it('tier 1: an opacity change swaps the look sheet and touches no node element', () => {
    const { graph, root, a } = fixture();
    const { preview, twin, behavior } = boot(graph, root);
    graph.updateComponent(a.id, 'appearance', { opacity: 0.5 });
    const layouts = preview.stats.layouts;
    const { runs, cleanups } = behavior.stats;
    const records = applyAndRecord(patchOf(graph, root));
    const lookStyle = document.querySelector('style[data-crystal-look]')!;
    expect(records.length).toBeGreaterThan(0);
    // Only the look sheet's text changed.
    expect(records.every((r) => lookStyle.contains(r.target))).toBe(true);
    expect(twin.stats.lookSwaps).toBe(1);
    expect(preview.stats.layouts).toBe(layouts);
    expect(behavior.stats).toMatchObject({ runs, cleanups });
  });

  it('tier 2: adding a card keeps every unchanged keyed element and re-solves the layout', () => {
    const { graph, root, a, b, t } = fixture();
    const { preview, twin } = boot(graph, root);
    const ids = [root.id, a.id, b.id, t.id];
    const elements = ids.map(keyed);
    expect(elements.every((element) => element !== null)).toBe(true);
    keyed(b.id)!.querySelector('.crystal-body')!.classList.add('page-state');
    const c = createNode('rect', {
      transform: { x: 0, y: 0, width: 120, height: 60, rotation: 0 },
    });
    graph.addNode(c, root.id);
    const layouts = preview.stats.layouts;
    applyAndRecord(patchOf(graph, root));
    // Same object identity, element by element.
    const now = ids.map(keyed);
    ids.forEach((_, index) => expect(now[index]).toBe(elements[index]));
    expect(
      keyed(b.id)!
        .querySelector('.crystal-body')!
        .classList.contains('page-state'),
    ).toBe(true);
    expect(keyed(c.id)).not.toBeNull();
    expect(twin.stats.modelReplacements).toBe(1);
    expect(preview.stats.layouts).toBe(layouts + 1);
  });

  it('tier 3: changing one entry re-runs exactly that entry after one cleanup', () => {
    const { graph, root, a, e1, e2 } = fixture();
    const { preview, behavior } = boot(graph, root);
    expect(win.__runs).toEqual({ [e1.id]: 1, [e2.id]: 1 });
    graph.updateComponent(a.id, 'behavior', {
      entries: [{ ...e1, js: e1.js + ';' }],
    });
    const layouts = preview.stats.layouts;
    const { compiles } = behavior.stats;
    applyAndRecord(patchOf(graph, root));
    expect(win.__runs).toEqual({ [e1.id]: 2, [e2.id]: 1 });
    expect(win.__cleanups).toEqual({ [e1.id]: 1 });
    expect(preview.stats.layouts).toBe(layouts);
    expect(behavior.stats.compiles).toBe(compiles + 1);
  });

  it('a node rebuilt whole by the morph is re-solved, not only repainted', () => {
    const { graph, root, a } = fixture();
    const { preview, twin } = boot(graph, root);
    const element = keyed(a.id);
    const patch = patchOf(graph, root);
    // The same document with A's body wrapped in a .crystal-variant: the
    // morph cannot sync it in place and rebuilds A with its exported size.
    const template = document.createElement('template');
    template.innerHTML = patch.bodyHtml;
    const body = template.content.querySelector(
      `[data-crystal-key="${a.id}"] > .crystal-body`,
    )!;
    const variant = document.createElement('div');
    variant.className = 'crystal-variant';
    variant.append(...body.childNodes);
    body.append(variant);
    const wrapper = document.createElement('div');
    wrapper.append(template.content);
    const layouts = preview.stats.layouts;
    applyAndRecord({ ...patch, bodyHtml: wrapper.innerHTML });
    expect(keyed(a.id)).not.toBe(element);
    expect(twin.stats).toMatchObject({
      modelReplacements: 0,
      relayouts: 1,
      repaints: 0,
    });
    expect(preview.stats.layouts).toBe(layouts + 1);
  });

  it('an identical patch produces no mutation, no layout and no entry run', () => {
    const { graph, root } = fixture();
    const { preview, behavior } = boot(graph, root);
    const layouts = preview.stats.layouts;
    const { runs, cleanups, compiles } = behavior.stats;
    expect(applyAndRecord(patchOf(graph, root))).toEqual([]);
    expect(preview.stats.layouts).toBe(layouts);
    expect(behavior.stats).toMatchObject({ runs, cleanups, compiles });
  });
});

describe('paint-only patches against the solved geometry', () => {
  it('resizes a swapped paint layer of a Fill-width node to its solved box, exactly as a relayout would', () => {
    const { graph, root } = fixture();
    const f = createNode('ellipse', {
      transform: { x: 0, y: 0, width: 120, height: 60, rotation: 0 },
      fills: {
        fills: [
          {
            visible: true,
            opacity: 1,
            paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
          },
        ],
      },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'fixed' },
      },
    });
    graph.addNode(f, root.id);
    const { preview, twin } = boot(graph, root, 500);
    const svg = () => keyed(f.id)!.querySelector('svg.crystal-paint')!;
    // Solved against the 500 px viewport (minus 10 px padding each side),
    // not the exported 120.
    expect(keyed(f.id)!.style.width).toBe('480px');
    graph.updateCollectionItem(f.id, 'fills', graph.ensureCollectionItemId(f.id, 'fills', 0)!, {
      visible: true,
      opacity: 1,
      paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    });
    const patch = patchOf(graph, root);
    expect(patch.bodyHtml).toContain('width="120"');
    const layouts = preview.stats.layouts;
    const before = svg();
    applyAndRecord(patch);
    expect(svg()).not.toBe(before);
    expect(svg().getAttribute('width')).toBe('480');
    expect(svg().getAttribute('viewBox')).toBe('0 0 480 60');
    expect(preview.stats.layouts).toBe(layouts);
    expect(twin.stats).toMatchObject({
      modelReplacements: 0,
      relayouts: 0,
      repaints: 1,
    });
    const repainted = svg().outerHTML;
    preview.relayout();
    expect(svg().outerHTML).toBe(repainted);
  });

  it('re-solves a stroke weight change on a container whose strokes take part in layout', () => {
    const { graph, root } = fixture();
    graph.insertCollectionItem(root.id, 'strokes', STROKE);
    const { preview, twin } = boot(graph, root);
    const replacePaint = vi.spyOn(preview, 'replacePaint');
    graph.updateCollectionItem(root.id, 'strokes', graph.ensureCollectionItemId(root.id, 'strokes', 0)!, {
      weight: uniformValue(6),
    });
    const layouts = preview.stats.layouts;
    applyAndRecord(patchOf(graph, root));
    expect(replacePaint).toHaveBeenCalledTimes(1);
    expect(replacePaint).toHaveReturnedWith(null);
    expect(twin.stats.modelReplacements).toBe(1);
    expect(preview.stats.layouts).toBe(layouts + 1);
  });
});
