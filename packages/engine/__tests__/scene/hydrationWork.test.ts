import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { rebuildShadow } from '../../src/scene/shadow';
import { createNode } from '../../src/nodes/factory';
import { solidFill, createDefaultStroke } from '@repo/paint';
import { SYS_INDEX, SYS_PARENT_ID } from '../../src/scene/keys';
import * as hierarchyProjection from '../../src/scene/hierarchyProjection';

// Cold hydration is the whole cost of opening a page: every node is decoded
// once and the forest indexed once. These tests count the work that hydration
// must NOT repeat, so a regression shows up as a number, not as a slower open.

vi.mock('../../src/scene/hierarchyProjection', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../src/scene/hierarchyProjection')
    >();
  return { ...actual, projectParentLinks: vi.fn(actual.projectParentLinks) };
});
const projectParentLinks = vi.mocked(hierarchyProjection.projectParentLinks);

const origin = Symbol('local');
function frame(id: string) {
  return { ...createNode('frame'), id };
}

/** A seeded document, reopened cold the way a page is bootstrapped. */
function hydrate(
  seed: (graph: SceneGraph, nodes: Y.Map<Y.Map<unknown>>) => void,
) {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(doc, nodes, origin);
  seed(graph, nodes);
  graph.destroy();
  const cold = new Y.Doc();
  Y.applyUpdate(cold, Y.encodeStateAsUpdate(doc));
  projectParentLinks.mockClear();
  const coldNodes = cold.getMap<Y.Map<unknown>>('nodes');
  return { graph: new SceneGraph(cold, coldNodes, origin), nodes: coldNodes };
}

afterEach(() => vi.restoreAllMocks());

describe('cold hydration work', () => {
  it('indexes a well-formed forest without running the cycle projection', () => {
    const { graph } = hydrate((g) => {
      g.addNode(frame('root'));
      g.addNode(frame('child'), 'root');
      g.addNode(frame('grandchild'), 'child');
      g.addNode(frame('other'));
    });
    expect(projectParentLinks).not.toHaveBeenCalled();
    expect(graph.getRootIds()).toEqual(['root', 'other']);
    expect(graph.getChildIds('child')).toEqual(['grandchild']);
    graph.destroy();
  });

  it('roots missing and self parents without the projection, and projects a cycle once', () => {
    const { graph, nodes } = hydrate((g, n) => {
      for (const id of ['a', 'b', 'c', 'orphan', 'self']) g.addNode(frame(id));
      g.addNode(frame('under-b'), 'b');
      n.get('orphan')!.set(SYS_PARENT_ID, 'gone');
      n.get('self')!.set(SYS_PARENT_ID, 'self');
      n.get('a')!.set(SYS_PARENT_ID, 'c');
      n.get('b')!.set(SYS_PARENT_ID, 'a');
      n.get('c')!.set(SYS_PARENT_ID, 'b');
    });
    // The cycle a → c → b → a is cut at its smallest id, as the projection
    // defines; the CRDT intent itself is untouched.
    expect(projectParentLinks).toHaveBeenCalledOnce();
    expect(graph.getNode('a')?.parentId).toBeNull();
    expect(graph.getNode('c')?.parentId).toBe('b');
    expect(graph.getNode('b')?.parentId).toBe('a');
    expect(graph.getNode('orphan')?.parentId).toBeNull();
    expect(graph.getNode('self')?.parentId).toBeNull();
    expect([...graph.getChildIds('b')].sort()).toEqual(['c', 'under-b']);
    expect(nodes.get('a')!.get(SYS_PARENT_ID)).toBe('c');
    graph.destroy();
  });

  it('decodes collections without Y.Map#toJSON or Y.Map#size', () => {
    const toJSON = vi.spyOn(Y.Map.prototype, 'toJSON');
    const size = vi.spyOn(Y.Map.prototype, 'size', 'get');
    const { graph, nodes } = hydrate((g) => {
      g.addNode({
        ...frame('styled'),
        components: {
          ...frame('styled').components,
          fills: {
            fills: [
              { ...solidFill({ r: 1, g: 0, b: 0, a: 1 }), visible: true },
              { ...solidFill({ r: 0, g: 0, b: 1, a: 1 }), visible: false },
            ],
          },
          strokes: { strokes: [createDefaultStroke()] },
          valueSources: { sources: { opacity: { source: '{op}' } } },
          themeOverrides: { overrides: { group: 'theme' } },
        },
      });
    });
    toJSON.mockClear();
    size.mockClear();
    const yNode = nodes.get('styled')!;
    const node = rebuildShadow(yNode)!;
    expect(toJSON).not.toHaveBeenCalled();
    expect(size).not.toHaveBeenCalled();

    // Same rows, same key order as `toJSON()` with `sys:index` left out,
    // ordered by `sys:index`.
    const yFills = yNode.get('fills') as Y.Array<Y.Map<unknown>>;
    const expected = yFills
      .map((row) => row.toJSON() as Record<string, unknown>)
      .sort((x, y) => {
        // Code-unit order, as fractional indices compare.
        const [a, b] = [String(x[SYS_INDEX]), String(y[SYS_INDEX])];
        return a < b ? -1 : a > b ? 1 : 0;
      })
      .map(({ [SYS_INDEX]: _index, ...rest }) => rest);
    expect(node.components.fills!.fills).toEqual(expected);
    node.components.fills!.fills.forEach((fill, i) =>
      expect(Object.keys(fill)).toEqual(Object.keys(expected[i]!)),
    );
    expect(graph.getNode('styled')).toEqual(node);
    graph.destroy();
  });
});
