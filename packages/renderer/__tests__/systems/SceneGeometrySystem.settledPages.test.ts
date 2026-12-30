import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import {
  SceneGraph,
  type SceneGraphLike,
  type ComponentIndexChange,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import { DirtyTracker } from '../../src/core/DirtyTracker';
import { effectiveSceneGraph } from '../../src/rendering/helpers/effectiveSceneGraph';
import { allDirty, fixture } from './invariants/_fixedFreeGeometryFixture';
import {
  clearFontRegistry,
  getRegistered,
  registerFont,
} from '../../src/shapes/text/harfbuzzjs/fontRegistry';

function interBytes(): ArrayBuffer {
  const data = readFileSync(
    join(
      __dirname,
      '../../../client/product/src/assets/fonts/InterVariable.ttf',
    ),
  );
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}

/**
 * Returning to a page whose geometry was settled and has not changed since
 * restores that settled geometry instead of projecting the page again, and
 * the restored page reads exactly as a fresh projection of it.
 */

/** A Flex column whose stored boxes were written without layout. */
function unsettledPage(doc: Y.Doc, name: string): SceneGraph {
  const graph = new SceneGraph(
    doc,
    doc.getMap<Y.Map<unknown>>(name),
    Symbol(name),
  );
  const column = createNode('frame', {
    transform: { x: 0, y: 0, width: 400, height: 200 },
    children: {
      clipContent: false,
      flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: 'vertical' },
    },
  });
  column.id = `${name}-column`;
  graph.addNode(column);
  for (let index = 0; index < 4; index++) {
    const card = createNode('rect', {
      transform: { x: 3, y: 5, width: 50 + index * 10, height: 30 },
      layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
    });
    card.id = `${name}-card-${index}`;
    graph.addNode(card, column.id);
  }
  return graph;
}

function setup() {
  const owner = fixture(Y.encodeStateAsUpdate(new Y.Doc()));
  const pages = {
    a: unsettledPage(owner.doc, 'a'),
    b: unsettledPage(owner.doc, 'b'),
  };
  const listeners = new Set<(change: ComponentIndexChange) => void>();
  const components: ComponentIndexReader & {
    subscribeComponentIndex(
      listener: (change: ComponentIndexChange) => void,
    ): () => void;
  } = {
    resolveComponentSet: () => undefined,
    getComponentSet: () => undefined,
    getVariant: () => undefined,
    getVariantLayer: () => undefined,
    getInstances: () => [],
    subscribeComponentIndex: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  let active: SceneGraph = pages.a;
  Object.assign(owner.context.state, {
    getGraph: () => active,
    getComponentIndex: () => components,
  });
  const projections: number[] = [];
  const project = owner.projection.project.bind(owner.projection);
  owner.projection.project = (...args) => {
    projections.push(1);
    return project(...args);
  };
  const show = (name: 'a' | 'b', resync = false) => {
    active = pages[name];
    owner.local.rebind(active);
    if (!resync) return owner.system.update(allDirty());
    const tracker = new DirtyTracker(owner.context.state);
    try {
      tracker.markAll();
      owner.system.update(tracker.flush());
    } finally {
      tracker.dispose();
    }
  };
  const boxes = () =>
    [...effectiveSceneGraph(active, owner.local).getAllNodes()].map(
      ([id, node]) => [id, node.components.transform] as const,
    );
  const changeComponents = () => {
    for (const listener of listeners)
      listener({ pageId: 'a', componentSetIds: new Set() });
  };
  return { owner, pages, projections, show, boxes, changeComponents };
}

describe('SceneGeometrySystem settled pages', () => {
  afterEach(() => clearFontRegistry());

  it('settles an unfinished paste on returning after its page was unbound', () => {
    const { owner, pages, show, boxes } = setup();
    try {
      show('a', true);
      const card = createNode('rect', {
        transform: { x: 900, y: 900, width: 120, height: 50 },
        layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
      });
      pages.a.addNode(card, 'a-column');
      owner.system.update({
        ...allDirty(),
        nodes: new Set(),
        stagedNodes: new Set([card.id]),
      });
      show('b', true);
      show('a', true);
      const returned = boxes();
      show('a', true);
      expect(returned).toEqual(boxes());
    } finally {
      owner.close();
    }
  });

  it('forgets the layout that omitted an arriving child even if the last frame also changed visible rows', () => {
    const { owner, show, boxes } = setup();
    try {
      const staged = new Set(['a-card-1']);
      Object.assign(owner.context, {
        staging: {
          isStaged: (id: string) => staged.has(id),
          stagedRoots: () => [...staged],
          get offLayout() {
            return staged.size ? (id: string) => staged.has(id) : undefined;
          },
          revision: 1,
        },
      });
      show('a', true);
      staged.clear();
      show('b', true);
      show('a', true);
      const returned = boxes();
      show('a', true);
      expect(returned).toEqual(boxes());
    } finally {
      owner.close();
    }
  });

  it('restores through markAll but never reuses live text editing geometry', () => {
    const { owner, projections, show, boxes } = setup();
    try {
      show('a', true);
      const projected = boxes();
      show('b', true);
      projections.length = 0;
      show('a', true);
      expect(projections).toHaveLength(0);
      expect(boxes()).toEqual(projected);

      show('b', true);
      owner.setEditing('a-card-1');
      projections.length = 0;
      show('a', true);
      expect(projections.length).toBeGreaterThan(0);
      // The editor can exit after the last projection, before the rebind.
      owner.setEditing(null);
      show('b', true);
      projections.length = 0;
      show('a', true);
      expect(projections.length).toBeGreaterThan(0);
      expect(boxes()).toEqual(projected);
    } finally {
      owner.close();
    }
  });

  it('does not materialize a second page map to read ordinary container sizes', () => {
    const { owner, show, boxes } = setup();
    try {
      show('a', true);
      const projected = boxes();
      show('b', true);
      const system = owner.system as unknown as {
        geometryReadGraph(
          graph: SceneGraphLike,
          limit?: number,
        ): SceneGraphLike;
      };
      const read = system.geometryReadGraph.bind(system);
      const scans = vi.fn();
      vi.spyOn(system, 'geometryReadGraph').mockImplementation(
        (source, limit) => {
          const view = read(source, limit);
          expect(view).not.toBe(source);
          const all = view.getAllNodes.bind(view);
          vi.spyOn(view, 'getAllNodes').mockImplementation(() => {
            scans();
            return all();
          });
          return view;
        },
      );
      show('a', true);
      expect(scans).not.toHaveBeenCalled();
      expect(boxes()).toEqual(projected);
    } finally {
      owner.close();
    }
  });

  it('restores the unchanged page exactly and does not echo restored overrides', () => {
    const { owner, projections, show, boxes } = setup();
    try {
      show('a');
      const projected = boxes();
      // The stored column is 400 × 200; its cards were placed by layout.
      expect(projected.find(([id]) => id === 'a-card-1')![1].y).not.toBe(5);
      show('b');

      const echoed: string[] = [];
      const stop = owner.local.subscribe((change) => {
        if (!owner.system.refeedsLocalSceneChange(change))
          echoed.push(...change.affectedIds);
      });
      try {
        projections.length = 0;
        show('a');
        expect(projections).toEqual([]);
        expect(boxes()).toEqual(projected);
        // Rebind can release page b. The restored overrides of a may not echo.
        expect(echoed.filter((id) => id.startsWith('a-'))).toEqual([]);
      } finally {
        stop();
      }
    } finally {
      owner.close();
    }
  });

  it('reprojects after a hidden page edit and independently after an index notification', () => {
    const { owner, pages, projections, show, boxes, changeComponents } =
      setup();
    try {
      show('a');
      show('b');
      pages.a.updateComponent('a-card-0', 'transform', { height: 90 });
      projections.length = 0;
      show('a');
      expect(projections.length).toBeGreaterThan(0);
      expect(boxes().find(([id]) => id === 'a-card-1')![1].y).toBeGreaterThan(
        90,
      );

      show('b');
      projections.length = 0;
      show('a');
      expect(projections).toEqual([]);

      show('b');
      changeComponents();
      projections.length = 0;
      show('a');
      expect(projections.length).toBeGreaterThan(0);
    } finally {
      owner.close();
    }
  });

  it('restores after font lookups reorder the registry and reprojects for a new face', async () => {
    await registerFont('Settled A', interBytes());
    await registerFont('Settled B', interBytes());
    const { owner, projections, show, boxes } = setup();
    try {
      show('a');
      const projected = boxes();
      show('b');
      // Every text lookup moves its slot to the registry's tail.
      getRegistered('Settled A');
      projections.length = 0;
      show('a');
      expect(projections).toEqual([]);
      expect(boxes()).toEqual(projected);

      show('b');
      await registerFont('Settled C', interBytes());
      projections.length = 0;
      show('a');
      expect(projections.length).toBeGreaterThan(0);
    } finally {
      owner.close();
    }
  });
});
