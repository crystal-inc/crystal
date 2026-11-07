import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import {
  SceneGraph,
  type ComponentIndexChange,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import { effectiveSceneGraph } from '../../src/rendering/helpers/effectiveSceneGraph';
import { allDirty, fixture } from './invariants/_fixedFreeGeometryFixture';
import {
  clearFontRegistry,
  getRegistered,
  registerFont,
} from '../../src/shapes/text/harfbuzzjs/fontRegistry';

function interBytes(): ArrayBuffer {
  const data = readFileSync(
    join(__dirname, '../../../client/product/src/assets/fonts/InterVariable.ttf'),
  );
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}

/**
 * Returning to a page whose geometry was settled and has not changed since
 * restores that settled geometry instead of projecting the page again — and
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
  const show = (name: 'a' | 'b') => {
    active = pages[name];
    owner.local.rebind(active);
    owner.system.update(allDirty());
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

  it('restores an unchanged page without projecting it, exactly as projected', () => {
    const { owner, projections, show, boxes } = setup();
    try {
      show('a');
      const projected = boxes();
      // The stored column is 400 × 200; its cards were placed by layout.
      expect(projected.find(([id]) => id === 'a-card-1')![1].y).not.toBe(5);
      show('b');
      projections.length = 0;
      show('a');
      expect(projections).toEqual([]);
      expect(boxes()).toEqual(projected);
    } finally {
      owner.close();
    }
  });

  it('hands a restored page to the frame instead of echoing it back as LocalScene changes', () => {
    // A page switch is a whole-scene frame: the bulk it triggers already
    // carries every restored override. Forwarding the restore's own LocalScene
    // writes into the next frame re-encoded every restored node a second time.
    const { owner, show } = setup();
    try {
      show('a');
      show('b');
      const echoed: string[] = [];
      const stop = owner.local.subscribe((change) => {
        if (!owner.system.refeedsLocalSceneChange(change))
          echoed.push(...change.affectedIds);
      });
      show('a');
      stop();
      // The overlay's own rebind releases page b; nothing of page a may echo.
      expect(echoed.filter((id) => id.startsWith('a-'))).toEqual([]);
    } finally {
      owner.close();
    }
  });

  it('projects a page edited while it was away', () => {
    const { owner, pages, projections, show, boxes } = setup();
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
    } finally {
      owner.close();
    }
  });

  it('projects again after any component index change', () => {
    const { owner, projections, show, changeComponents } = setup();
    try {
      show('a');
      show('b');
      changeComponents();
      projections.length = 0;
      show('a');
      expect(projections.length).toBeGreaterThan(0);
    } finally {
      owner.close();
    }
  });

  it('restores after font lookups reorder the registry', async () => {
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
    } finally {
      owner.close();
    }
  });

  it('projects again after a face is registered while away', async () => {
    await registerFont('Settled A', interBytes());
    const { owner, projections, show } = setup();
    try {
      show('a');
      show('b');
      await registerFont('Settled B', interBytes());
      projections.length = 0;
      show('a');
      expect(projections.length).toBeGreaterThan(0);
    } finally {
      owner.close();
    }
  });
});
