import { describe, expect, expectTypeOf, it } from 'vitest';
import { setIdGenerator } from '@repo/shared';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  DEFAULT_NODE_NAMES,
  hasComponent,
  textFragmentToPmJson,
  type BaseNode,
  type NodeType,
} from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import {
  FIXTURE_CATALOG,
  FIXTURE_ENTRIES,
  type E2EFixtureEntry,
  type E2EFixtureId,
} from '@/features/e2e-fixtures/fixtureCatalog';

const EXPECTED_IDS = [
  'empty-canvas',
  'single-rectangle',
  'all-node-types',
  'nested-rotated-clipped',
  'overlapping-shapes',
  'text-editing',
  'selection-and-handles',
  'path-and-gradient-editing',
  'components-and-instances',
  'auto-layout-and-constraints',
  'persistence-and-export',
  'renderer-canonical-effects',
  'renderer-canonical-text-images',
] as const satisfies readonly E2EFixtureId[];

/**
 * Reset the id generator to a deterministic sequence. Called before every build
 * so two builds of the same fixture assign identical ids — any divergence in the
 * serialized scene is then a genuine non-determinism, not id churn.
 */
function resetIds(): void {
  let counter = 0;
  setIdGenerator(() => `e2e_${++counter}`);
}

/** JSON-stable projection of a node — text fragments become PM JSON. */
function serializeNode(node: BaseNode): unknown {
  const components: Record<string, unknown> = { ...node.components };
  if (hasComponent(node, 'text')) {
    components.text = {
      ...node.components.text,
      doc: textFragmentToPmJson(node.components.text.doc),
    };
  }
  return {
    id: node.id,
    type: node.type,
    name: node.name,
    parentId: node.parentId,
    components,
  };
}

/** Serialize a graph's nodes, sorted by id, to a byte-comparable string. */
function serializeGraph(graph: SceneGraph): string {
  const nodes = [...graph.getAllNodes().values()]
    .map(serializeNode)
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return JSON.stringify(nodes);
}

function buildSerialized(entry: E2EFixtureEntry): string {
  resetIds();
  const graph = createStandaloneSceneGraph();
  entry.build(graph);
  return serializeGraph(graph);
}

function nodeNames(entry: E2EFixtureEntry): string[] {
  resetIds();
  const graph = createStandaloneSceneGraph();
  entry.build(graph);
  return [...graph.getAllNodes().values()].map((node) => node.name);
}

describe('fixtureCatalog', () => {
  describe('catalog exhaustiveness', () => {
    it('has an entry for every E2EFixtureId and no extras', () => {
      // Type-level: the record key set is EXACTLY the union — a new id without an
      // entry (or an entry without an id) fails compilation.
      expectTypeOf<Exclude<E2EFixtureId, keyof typeof FIXTURE_CATALOG>>().toEqualTypeOf<never>();
      expectTypeOf<Exclude<keyof typeof FIXTURE_CATALOG, E2EFixtureId>>().toEqualTypeOf<never>();

      expect(Object.keys(FIXTURE_CATALOG).sort()).toEqual([...EXPECTED_IDS].sort());
    });

    it('keys each entry by its own id', () => {
      for (const id of Object.keys(FIXTURE_CATALOG) as E2EFixtureId[]) {
        expect(FIXTURE_CATALOG[id].id).toBe(id);
      }
    });

    it('exposes the entries in declaration order', () => {
      expect(FIXTURE_ENTRIES.map((entry) => entry.id)).toEqual(EXPECTED_IDS);
    });
  });

  describe('label uniqueness', () => {
    it('gives every fixture a unique, non-empty launcher label', () => {
      const labels = FIXTURE_ENTRIES.map((entry) => entry.label);
      expect(new Set(labels).size).toBe(labels.length);
      for (const label of labels) expect(label.length).toBeGreaterThan(0);
    });

    it('gives every fixture a unique workspace id', () => {
      const ids = FIXTURE_ENTRIES.map((entry) => entry.workspaceId);
      expect(new Set(ids).size).toBe(ids.length);
    });
  });

  describe.each(FIXTURE_ENTRIES)('fixture $id', (entry) => {
    it('builds deterministically byte-for-byte across two reset builds', () => {
      const first = buildSerialized(entry);
      const second = buildSerialized(entry);
      expect(second).toBe(first);
    });

    it('produces the expected node population', () => {
      const names = nodeNames(entry);
      if (entry.id === 'empty-canvas') {
        expect(names).toHaveLength(0);
      } else {
        expect(names.length).toBeGreaterThan(0);
      }
    });

    it('gives every exposed node a unique accessible name', () => {
      const names = nodeNames(entry);
      expect(new Set(names).size).toBe(names.length);
    });
  });

  describe('single-rectangle preserves the spike guarantee', () => {
    it('builds exactly one red rectangle named "Movable rectangle" at the proof coordinates', () => {
      resetIds();
      const graph = createStandaloneSceneGraph();
      FIXTURE_CATALOG['single-rectangle'].build(graph);

      const nodes = [...graph.getAllNodes().values()];
      expect(nodes).toHaveLength(1);
      expect(nodes[0]).toMatchObject({
        name: 'Movable rectangle',
        type: 'rect',
        parentId: null,
        components: {
          transform: { x: 200, y: 200, width: 100, height: 100 },
          fills: {
            fills: [{ paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } } }],
          },
        },
      });
    });
  });

  describe('all-node-types covers every NodeType', () => {
    it('includes at least one node of each NodeType', () => {
      resetIds();
      const graph = createStandaloneSceneGraph();
      FIXTURE_CATALOG['all-node-types'].build(graph);

      const present = new Set<NodeType>([...graph.getAllNodes().values()].map((node) => node.type));
      const allTypes = Object.keys(DEFAULT_NODE_NAMES) as NodeType[];
      for (const type of allTypes) expect(present).toContain(type);
    });

    it('keeps the grouped child in parent-local coordinates', () => {
      resetIds();
      const graph = createStandaloneSceneGraph();
      FIXTURE_CATALOG['all-node-types'].build(graph);

      const group = [...graph.getAllNodes().values()].find((node) => node.name === 'All types group');
      const child = [...graph.getAllNodes().values()].find((node) => node.name === 'All types group child');

      expect(group?.components.transform).toMatchObject({
        x: 140,
        y: 0,
        width: 100,
        height: 100,
      });
      expect(child).toMatchObject({
        parentId: group?.id,
        components: { transform: { x: 10, y: 10, width: 70, height: 70 } },
      });
    });

    it('uses a horizontally asymmetric path so flip visuals are distinguishable', () => {
      resetIds();
      const graph = createStandaloneSceneGraph();
      FIXTURE_CATALOG['all-node-types'].build(graph);
      const path = [...graph.getAllNodes().values()].find((node) => node.name === 'All types path');
      expect(path).toBeDefined();
      if (!path || !hasComponent(path, 'path')) throw new Error('fixture path is missing');

      const points = new Set(path.components.path.subPaths[0]?.vertices.map(({ x, y }) => `${x},${y}`));
      const mirrored = new Set(path.components.path.subPaths[0]?.vertices.map(({ x, y }) => `${100 - x},${y}`));
      expect(mirrored).not.toEqual(points);
    });
  });
});
