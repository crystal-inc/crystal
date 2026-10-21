// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serializeTwin } from '../../../src/html-export';
import { morphByKey } from '../../../src/html-export/runtime/morphByKey';
import { createBehaviorEntry } from '../../../src/nodes/behavior';
import { createNode } from '../../../src/nodes/factory';
import { createStandaloneTextFragment } from '../../../src/nodes/text/textDocFragment';
import type { BaseNode } from '../../../src/nodes/types';
import type { SceneGraph } from '../../../src/scene/SceneGraph';
import { createStandaloneSceneGraph } from '../../../src/testing';

function textDoc(text: string) {
  return createStandaloneTextFragment({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });
}

const fill = (r: number) => ({
  fills: [
    {
      visible: true,
      opacity: 1,
      paint: { type: 'solid' as const, color: { r, g: 0, b: 0, a: 1 } },
    },
  ],
});

function recolor(graph: SceneGraph, id: string, r: number): void {
  graph.updateCollectionItem(id, 'fills', graph.ensureCollectionItemId(id, 'fills', 0)!, fill(r).fills[0]!);
}

/** Root frame with A, B (B carries a behavior wrapper) and text T. */
function fixture() {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    transform: { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
  });
  graph.addNode(root);
  const a = createNode('rect', { fills: fill(1) });
  const b = createNode('rect', {
    behavior: {
      entries: [createBehaviorEntry({ kind: 'hover', html: '<i>tip</i>' })],
    },
  });
  const t = createNode('text', {
    text: { ...createNode('text').components.text!, doc: textDoc('Hello') },
  });
  graph.addNode(a, root.id);
  graph.addNode(b, root.id);
  graph.addNode(t, root.id);
  return { graph, root, a, b, t };
}

function body(graph: SceneGraph, root: BaseNode): HTMLElement {
  const result = serializeTwin(graph, root.id, {});
  if (!result.ok) throw new Error(result.error.kind);
  const template = document.createElement('template');
  template.innerHTML = result.patch.bodyHtml;
  const main = document.createElement('main');
  main.append(template.content);
  return main;
}

let live: HTMLElement;
function mount(previous: HTMLElement): void {
  live = previous.cloneNode(true) as HTMLElement;
  document.body.append(live);
}
const keyed = (key: string) =>
  live.querySelector<HTMLElement>(`[data-crystal-key="${key}"]`)!;

function keyedAncestor(node: Node): string | null {
  let current: Node | null = node;
  while (current && current !== live) {
    if (current instanceof HTMLElement && current.dataset.crystalKey)
      return current.dataset.crystalKey;
    current = current.parentNode;
  }
  return null;
}

async function mutationsDuring(run: () => void): Promise<MutationRecord[]> {
  const observer = new MutationObserver(() => {});
  observer.observe(live, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  run();
  const records = observer.takeRecords();
  observer.disconnect();
  return records;
}

const hooks = () => ({ beforeRemove: vi.fn(), syncOuterStyle: false });

afterEach(() => {
  document.body.innerHTML = '';
});

describe('morphByKey', () => {
  it('keeps the element of every unchanged key and writes nothing to it', async () => {
    const { graph, root, b } = fixture();
    const previous = body(graph, root);
    mount(previous);
    const c = createNode('rect');
    graph.addNode(c, root.id);
    const next = body(graph, root);
    const before = keyed(b.id);
    let result!: ReturnType<typeof morphByKey>;
    const records = await mutationsDuring(() => {
      result = morphByKey(live, previous, next, hooks());
    });
    expect(keyed(b.id)).toBe(before);
    expect(records.filter((r) => keyedAncestor(r.target) === b.id)).toEqual([]);
    expect(result).toMatchObject({ added: [c.id], removed: [], changed: [] });
    expect(live.innerHTML).toBe(next.innerHTML);
  });

  it('writes nothing at all for an identical patch', async () => {
    const { graph, root } = fixture();
    const previous = body(graph, root);
    mount(previous);
    const records = await mutationsDuring(() =>
      morphByKey(live, previous, body(graph, root), hooks()),
    );
    expect(records).toEqual([]);
  });

  it('moves rather than recreates on reorder', () => {
    const { graph, root, a, b, t } = fixture();
    const previous = body(graph, root);
    mount(previous);
    const elements = [keyed(a.id), keyed(b.id), keyed(t.id)];
    graph.reorderChildren(root.id, [b.id, a.id, t.id]);
    const next = body(graph, root);
    const result = morphByKey(live, previous, next, hooks());
    expect(keyed(a.id)).toBe(elements[0]);
    expect(keyed(b.id)).toBe(elements[1]);
    const order = [
      ...keyed(root.id).querySelectorAll('[data-crystal-key]'),
    ].map((element) => element.getAttribute('data-crystal-key'));
    expect(order).toEqual([b.id, a.id, t.id]);
    expect(result).toMatchObject({ added: [], removed: [] });
    expect(live.innerHTML).toBe(next.innerHTML);
  });

  it('removes a deleted key after beforeRemove', () => {
    const { graph, root, a } = fixture();
    const previous = body(graph, root);
    mount(previous);
    const element = keyed(a.id);
    graph.removeNode(a.id);
    const h = hooks();
    h.beforeRemove.mockImplementation((removed: HTMLElement) =>
      expect(removed.isConnected).toBe(true),
    );
    const result = morphByKey(live, previous, body(graph, root), h);
    expect(h.beforeRemove).toHaveBeenCalledWith(element);
    expect(element.isConnected).toBe(false);
    expect(result.removed).toEqual([a.id]);
  });

  it('preserves an attribute a page script set when Crystal did not change it', () => {
    const { graph, root, a } = fixture();
    const previous = body(graph, root);
    mount(previous);
    keyed(a.id).querySelector('.crystal-body')!.classList.add('open');
    const paint = keyed(a.id).querySelector('.crystal-paint');
    recolor(graph, a.id, 0.5);
    const next = body(graph, root);
    const result = morphByKey(live, previous, next, hooks());
    expect(
      keyed(a.id).querySelector('.crystal-body')!.classList.contains('open'),
    ).toBe(true);
    expect(result.changed).toEqual([a.id]);
    expect(keyed(a.id).querySelector('.crystal-paint')).not.toBe(paint);
    expect(keyed(a.id).querySelector('.crystal-paint')!.outerHTML).toBe(
      next.querySelector(`[data-crystal-key="${a.id}"] .crystal-paint`)!
        .outerHTML,
    );
  });

  it('replaces a text block whose content changed and reports it', () => {
    const { graph, root, t } = fixture();
    const previous = body(graph, root);
    mount(previous);
    const element = keyed(t.id);
    graph.updateComponent(t.id, 'text', { doc: textDoc('Goodbye') });
    const result = morphByKey(live, previous, body(graph, root), hooks());
    expect(result.textChanged).toEqual([t.id]);
    expect(keyed(t.id)).toBe(element);
    expect(element.querySelector('.crystal-text')!.textContent).toBe('Goodbye');
  });

  it('leaves a behavior wrapper live when its markup did not change', () => {
    const { graph, root, b } = fixture();
    const previous = body(graph, root);
    mount(previous);
    const wrapper = keyed(b.id).querySelector('[data-crystal-behavior]');
    recolor(graph, b.id, 0.25);
    const result = morphByKey(live, previous, body(graph, root), hooks());
    expect(result.changed).toEqual([b.id]);
    expect(keyed(b.id).querySelector('[data-crystal-behavior]')).toBe(wrapper);
  });

  it('syncs the outer style only when asked', () => {
    const { graph, root, a } = fixture();
    const previous = body(graph, root);
    mount(previous);
    graph.updateComponent(a.id, 'transform', { width: 150 });
    morphByKey(live, previous, body(graph, root), hooks());
    expect(keyed(a.id).style.width).toBe('100px');
    mount(previous);
    morphByKey(live, previous, body(graph, root), {
      beforeRemove: () => {},
      syncOuterStyle: true,
    });
    expect(keyed(a.id).style.width).toBe('150px');
  });

  it('throws on a duplicate key before writing anything', async () => {
    const { graph, root, a } = fixture();
    const previous = body(graph, root);
    mount(previous);
    const next = previous.cloneNode(true) as HTMLElement;
    const children = next.querySelector('.crystal-children')!;
    children.append(
      next.querySelector(`[data-crystal-key="${a.id}"]`)!.cloneNode(true),
    );
    const records = await mutationsDuring(() =>
      expect(() => morphByKey(live, previous, next, hooks())).toThrow(
        /duplicate key/,
      ),
    );
    expect(records).toEqual([]);
  });

  it('throws on a keyed element outside the exported structure', () => {
    const { graph, root } = fixture();
    const previous = body(graph, root);
    mount(previous);
    const next = document.createElement('main');
    next.innerHTML =
      '<div><div class="crystal-node" data-crystal-key="x"></div></div>';
    expect(() => morphByKey(live, previous, next, hooks())).toThrow(
      /structure/,
    );
  });

  it('reports a replaced text block and calls beforePartsChange with the kept body first', () => {
    const { graph, root, t } = fixture();
    const previous = body(graph, root);
    mount(previous);
    const liveBody = keyed(t.id).querySelector('.crystal-body')!;
    const oldText = liveBody.querySelector('.crystal-text')!;
    graph.updateComponent(t.id, 'text', { doc: textDoc('Changed') });
    const seen: boolean[] = [];
    const result = morphByKey(live, previous, body(graph, root), {
      beforeRemove: () => {},
      beforePartsChange: (changed) => {
        expect(changed).toBe(liveBody);
        seen.push(oldText.isConnected);
      },
      syncOuterStyle: false,
    });
    expect(seen).toEqual([true]);
    expect(result.partsReplaced).toEqual([t.id]);
  });

  it('reports a replaced behavior wrapper', () => {
    const { graph, root, b } = fixture();
    const previous = body(graph, root);
    mount(previous);
    const entry = graph.getNode(b.id)!.components.behavior!.entries[0]!;
    graph.updateComponent(b.id, 'behavior', {
      entries: [{ ...entry, html: '<i>changed</i>' }],
    });
    const beforePartsChange = vi.fn();
    const result = morphByKey(live, previous, body(graph, root), {
      beforeRemove: () => {},
      beforePartsChange,
      syncOuterStyle: false,
    });
    expect(result.partsReplaced).toEqual([b.id]);
    expect(beforePartsChange).toHaveBeenCalledTimes(1);
    expect(
      keyed(b.id).querySelector('[data-crystal-behavior]')!.innerHTML,
    ).toBe('<i>changed</i>');
  });

  it('never reports a replaced paint layer: the look is not what entries hold', () => {
    const { graph, root, a } = fixture();
    const previous = body(graph, root);
    mount(previous);
    const oldPaint = keyed(a.id).querySelector('.crystal-paint');
    recolor(graph, a.id, 0.5);
    const beforePartsChange = vi.fn();
    const result = morphByKey(live, previous, body(graph, root), {
      beforeRemove: () => {},
      beforePartsChange,
      syncOuterStyle: false,
    });
    expect(result.changed).toEqual([a.id]);
    expect(result.partsReplaced).toEqual([]);
    expect(beforePartsChange).not.toHaveBeenCalled();
    expect(keyed(a.id).querySelector('.crystal-paint')).not.toBe(oldPaint);
  });

  it('does not report parts for an attribute-only change', () => {
    const { graph, root, a } = fixture();
    const previous = body(graph, root);
    mount(previous);
    graph.updateNode(a.id, { name: 'Renamed' });
    const beforePartsChange = vi.fn();
    const result = morphByKey(live, previous, body(graph, root), {
      beforeRemove: () => {},
      beforePartsChange,
      syncOuterStyle: false,
    });
    expect(result.changed).toEqual([a.id]);
    expect(result.partsReplaced).toEqual([]);
    expect(beforePartsChange).not.toHaveBeenCalled();
    expect(keyed(a.id).dataset.crystalName).toBe('Renamed');
  });

  it('re-creates a key that moves to another parent (identity is kept per container)', () => {
    const { graph, root, a } = fixture();
    const group = createNode('frame');
    graph.addNode(group, root.id);
    const previous = body(graph, root);
    mount(previous);
    const element = keyed(a.id);
    graph.moveNode(a.id, group.id);
    const next = body(graph, root);
    const h = hooks();
    const result = morphByKey(live, previous, next, h);
    expect(keyed(a.id)).not.toBe(element);
    expect(element.isConnected).toBe(false);
    expect(h.beforeRemove).toHaveBeenCalledWith(element);
    expect(result.added).toContain(a.id);
    expect(result.removed).toContain(a.id);
    expect(keyed(a.id).parentElement!.closest('[data-crystal-key]')).toBe(
      keyed(group.id),
    );
    expect(live.innerHTML).toBe(next.innerHTML);
  });
  it('reports a node that gained a .crystal-variant as rebuilt whole', () => {
    const { graph, root, a } = fixture();
    const previous = body(graph, root);
    mount(previous);
    const element = keyed(a.id);
    const next = previous.cloneNode(true) as HTMLElement;
    const nextBody = next.querySelector(
      `[data-crystal-key="${a.id}"] > .crystal-body`,
    )!;
    const variant = document.createElement('div');
    variant.className = 'crystal-variant';
    variant.append(...nextBody.childNodes);
    nextBody.append(variant);
    const h = hooks();
    const result = morphByKey(live, previous, next, h);
    expect(result.rebuilt).toEqual([a.id]);
    expect(result.changed).toContain(a.id);
    expect(keyed(a.id)).not.toBe(element);
    expect(h.beforeRemove).toHaveBeenCalledWith(element);
    expect(live.innerHTML).toBe(next.innerHTML);
  });

  it('reports nothing rebuilt for an in-place change', () => {
    const { graph, root, a } = fixture();
    const previous = body(graph, root);
    mount(previous);
    recolor(graph, a.id, 0);
    const result = morphByKey(live, previous, body(graph, root), hooks());
    expect(result.changed).toEqual([a.id]);
    expect(result.rebuilt).toEqual([]);
  });
});
