import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createInstanceNode,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import type { SceneGraph } from '@repo/engine/scene';
import { ArrivalStaging } from '../../src/core/arrivalStaging/ArrivalStaging';
import type { StagedGeometryPort } from '../../src/core/arrivalStaging/types';
import { flexArrivalAllocation } from '../../src/systems/sceneGeometry/flexArrivalAllocation';
import { graphGeometryRead } from '../../src/systems/sceneGeometry/readPlan';
import { allDirty, drain } from './invariants/_fixedFreeGeometryFixture';
import {
  canonical,
  effective,
  owner,
  settle,
} from './invariants/_stagedLanding';

/**
 * A landing holding a component set and flex sections that place instances of
 * it: the instances' boxes come from the set, so what reads them stays
 * private (as on the ordinary path) while the rest is published. The landing
 * publishes what the ordinary path publishes, and its private boxes are those
 * of the same document opened afresh: the ordinary path keeps an instance at
 * the source size it first read until something re-solves it.
 */
function arrive(graph: SceneGraph): string[] {
  const nodes: BaseNode[] = [];
  const add = (node: BaseNode, id: string, parentId: string | null) => {
    node.id = id;
    graph.addNode(node, parentId);
    nodes.push(node);
  };
  const flex = (direction: 'horizontal' | 'vertical', extra = {}) =>
    createNode('frame', {
      transform: { x: 5, y: 5, width: 50, height: 50 },
      children: {
        clipContent: false,
        flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction },
      },
      ...extra,
    });
  graph.batchUpdate(() => {
    add(
      createNode('frame', {
        transform: { x: 900, y: 0, width: 400, height: 400 },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      'set',
      null,
    );
    add(
      flex('vertical', { componentVariant: { coordinates: {} } }),
      'variant',
      'set',
    );
    for (let i = 0; i < 4; i += 1)
      add(
        createNode('rect', { transform: { x: 0, y: 0, width: 20, height: 7 } }),
        `variant.${i}`,
        'variant',
      );
    add(flex('vertical'), 'page', null);
    for (let s = 0; s < 5; s += 1) {
      add(flex('horizontal'), `section.${s}`, 'page');
      add(
        createInstanceNode({
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          componentSetId: 'set',
          variantId: 'variant',
        }),
        `instance.${s}`,
        `section.${s}`,
      );
      add(
        createNode('rect', {
          transform: { x: 0, y: 0, width: 30, height: 30 },
        }),
        `rect.${s}`,
        `section.${s}`,
      );
    }
  });
  return nodes.map(({ id }) => id);
}

describe('a staged landing holding component sets', () => {
  it('settles its sets and instances where the ordinary path does', () => {
    const staged = owner();
    const reference = owner();
    try {
      arrive(reference.graph);
      settle(reference, drain(reference.graph));
      // The same document opened afresh: settled with no history behind it.
      const fresh = owner(Y.encodeStateAsUpdate(reference.doc));
      for (let frame = 0; frame < 3; frame += 1) {
        fresh.system.update(allDirty());
        drain(fresh.graph);
      }

      const members = arrive(staged.graph);
      drain(staged.graph);
      const port = staged.system.stagedGeometry;
      const set = new Set(members);
      let status = port.step(1, ['set', 'page'], set, 0);
      for (let i = 0; status === 'more' && i < 100_000; i += 1)
        status = port.step(1, ['set', 'page'], set, 0);
      expect(status).toBe('done');
      settle(staged, drain(staged.graph));

      expect(canonical(staged.graph)).toEqual(canonical(reference.graph));
      expect(effective(staged)).toEqual(effective(fresh));
      fresh.close();
      // Something stayed private: the instance-read boxes.
      expect(effective(staged)).not.toEqual(canonical(staged.graph));
    } finally {
      staged.close();
      reference.close();
    }
  });
});

/**
 * Hug columns of Fill rows under a plain frame: every row is placed and sized
 * by the landing, more than one publication chunk of them.
 */
function arriveColumns(graph: SceneGraph): Set<string> {
  const ids = new Set(['board']);
  graph.batchUpdate(() => {
    const board = createNode('frame', {
      transform: { x: 0, y: 0, width: 1000, height: 600 },
      children: { clipContent: false },
    });
    board.id = 'board';
    graph.addNode(board, null);
    for (let c = 0; c < 5; c += 1) {
      const column = createNode('frame', {
        transform: { x: c * 200, y: 0, width: 180, height: 10 },
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction: 'vertical',
            sizing: { horizontal: 'fixed', vertical: 'hug' },
          },
        },
      });
      column.id = `column.${c}`;
      graph.addNode(column, 'board');
      ids.add(column.id);
      for (let i = 0; i < 40; i += 1) {
        const row = createNode('rect', {
          transform: { x: 0, y: 0, width: 20, height: 8 },
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            sizing: { horizontal: 'fill', vertical: 'fixed' },
          },
        });
        row.id = `row.${c}.${i}`;
        graph.addNode(row, column.id);
        ids.add(row.id);
      }
    }
  });
  return ids;
}

describe('a staged landing publishing over several frames', () => {
  it('is no change of the page to a frame that runs the systems meanwhile', () => {
    const staged = owner();
    const reference = owner();
    try {
      arriveColumns(reference.graph);
      settle(reference, drain(reference.graph));

      const members = arriveColumns(staged.graph);
      // Staging keeps the arrival from the systems: they see it staged.
      staged.system.update({
        ...drain(staged.graph),
        nodes: new Set(),
        nodeTouches: new Map(),
        stagedNodes: members,
        isEmpty: false,
      });
      // One frame each, every deadline already past: the step suspends at
      // every pause point and writes one chunk per frame.
      let frame = 0;
      const step = () =>
        staged.system.stagedGeometry.step(1, ['board'], members, ++frame);
      const before = staged.graph.getVersion();
      let status = step();
      for (let i = 0; i < 100_000; i += 1) {
        if (status !== 'more' || staged.graph.getVersion() !== before) break;
        status = step();
      }
      // Part of the landing is published, the rest is still to come.
      expect(status).toBe('more');
      const published = staged.graph.getVersion();
      expect(published).not.toBe(before);

      // A pan runs the systems before the publication's echo is flushed:
      // nothing changed for them, so nothing is projected or written.
      staged.system.update({
        ...drain(staged.graph),
        nodes: new Set(),
        nodeTouches: new Map(),
        viewport: true,
        isEmpty: false,
      });
      expect(staged.graph.getVersion()).toBe(published);

      for (let i = 0; status === 'more' && i < 100_000; i += 1) status = step();
      expect(status).toBe('done');
      expect(canonical(staged.graph)).toEqual(canonical(reference.graph));
    } finally {
      staged.close();
      reference.close();
    }
  });
});

describe('a staged landing this view did not author', () => {
  it('settles in bounded steps, keeping what the ordinary path keeps private', () => {
    const unauthored = (f: ReturnType<typeof owner>) =>
      Object.assign(f.context.state, {
        getGeometryPublicationPermit: () => null,
      });
    const staged = owner();
    const reference = owner();
    unauthored(staged);
    unauthored(reference);
    try {
      arriveColumns(reference.graph);
      settle(reference, drain(reference.graph));

      const members = arriveColumns(staged.graph);
      drain(staged.graph);
      const arrived = canonical(staged.graph);
      let frame = 0;
      let steps = 0;
      let status = staged.system.stagedGeometry.step(
        1,
        ['board'],
        members,
        ++frame,
      );
      for (let i = 0; status === 'more' && i < 100_000; i += 1) {
        status = staged.system.stagedGeometry.step(
          1,
          ['board'],
          members,
          ++frame,
        );
        steps += 1;
      }
      // Bounded steps rather than the ordinary path's one frame.
      expect(status).toBe('done');
      expect(steps).toBeGreaterThan(1);
      settle(staged, drain(staged.graph));
      // Nothing is published; the view shows what the ordinary path shows.
      expect(canonical(staged.graph)).toEqual(arrived);
      expect(canonical(staged.graph)).toEqual(canonical(reference.graph));
      expect(effective(staged)).toEqual(effective(reference));
      expect(effective(staged)).not.toEqual(arrived);
    } finally {
      staged.close();
      reference.close();
    }
  });
});

describe('a departing landing', () => {
  it.each(['active', 'ended'])(
    'leaves unrelated geometry alone when deleting a leaf before reveal with an %s departure',
    (departureState) => {
      let graph: SceneGraph | null = null;
      let geometry: StagedGeometryPort | null = null;
      const emitted = new Set<string>();
      const staging = new ArrivalStaging({
        getGraph: () => graph,
        getActivePageId: () => 'page',
        isEmitted: (id) => emitted.has(id),
        canAdmit: () => true,
        getEditingNodeId: () => null,
        isGestureActive: () => false,
        isGeometrySettled: () => true,
        requestFrame: () => {},
        markNodesDirty: () => {},
        getGeometry: () => geometry,
      });
      const f = owner(undefined, staging);
      graph = f.graph;
      geometry = f.system.stagedGeometry;
      try {
        for (const id of arrive(f.graph)) emitted.add(id);
        settle(f, drain(f.graph));

        const landing = staging.port.beginLanding({ pageId: 'page' });
        arriveColumns(f.graph);
        landing.claim(['board']);
        landing.end();
        const arrival = staging.admit(drain(f.graph));
        const leaf = 'row.0.0';
        expect(arrival.stagedNodes?.has(leaf)).toBe(true);
        expect(staging.takeSlice()).toEqual([]);
        expect(staging.takeReveal()).toEqual([]);
        f.system.update(arrival);

        const departure = staging.port.beginDeparture({
          pageId: 'page',
          rootIds: ['board'],
        });
        f.graph.removeNode(leaf);
        if (departureState === 'ended') departure.end();
        const removal = staging.admit(drain(f.graph));
        expect(removal.nodes.has(leaf)).toBe(true);
        expect(removal.removedLandingNodes?.has(leaf)).toBe(true);
        expect(staging.isStaged(leaf)).toBe(departureState === 'active');

        const readChildren = vi.spyOn(f.graph, 'getChildIds');
        try {
          f.system.update(removal);
          expect(readChildren).not.toHaveBeenCalledWith('page');
        } finally {
          readChildren.mockRestore();
        }
        departure.end();
      } finally {
        f.close();
        staging.dispose();
      }
    },
  );
});

describe('a revealed landing', () => {
  it.each(['opened', 'incrementally edited'])(
    'is indexed on an %s page, so removing it projects only what it touched',
    (prior) => {
      let reveal: (rootIds: readonly string[]) => void = () => {};
      const staging = {
        isStaged: () => false,
        stagedRoots: () => [],
        revision: 0,
        onRevealed: (listener: (rootIds: readonly string[]) => void) => {
          reveal = listener;
          return () => {};
        },
        addPreparer: () => () => {},
      };
      const f = owner(undefined, staging);
      try {
        // An ordinary page beside it, settled and indexed.
        f.graph.addNode(
          createNode('frame', {
            transform: { x: -500, y: 0, width: 100, height: 100 },
          }),
        );
        const ordinary = drain(f.graph);
        if (prior === 'opened') f.system.update(allDirty());
        else settle(f, ordinary);
        const members = arriveColumns(f.graph);
        f.system.update({
          ...drain(f.graph),
          nodes: new Set(),
          nodeTouches: new Map(),
          stagedNodes: members,
          isEmpty: false,
        });
        let status = f.system.stagedGeometry.step(1, ['board'], members, 1);
        for (let i = 0; status === 'more' && i < 100_000; i += 1)
          status = f.system.stagedGeometry.step(1, ['board'], members, i + 2);
        expect(status).toBe('done');
        reveal(['board']);

        const scopes: string[] = [];
        const project = f.projection.project.bind(f.projection);
        f.projection.project = (read, options, graph) => {
          scopes.push(
            options?.invalidations === undefined ? 'full' : 'incremental',
          );
          return project(read, options, graph);
        };
        f.graph.removeNode('board');
        f.system.update(drain(f.graph));
        expect(scopes).toEqual(['incremental']);
        settle(f, drain(f.graph));
        // What it settled is what a fresh projection of the same page settles.
        const fresh = owner(Y.encodeStateAsUpdate(f.doc));
        try {
          expect(effective(f)).toEqual(effective(fresh));
        } finally {
          fresh.close();
        }
      } finally {
        f.close();
      }
    },
  );
});

/** A geometry owner driven by a real `ArrivalStaging`, as the binding drives it. */
function withStaging(
  forceFallback = false,
  wrapGeometry: (port: StagedGeometryPort) => StagedGeometryPort = (port) =>
    port,
) {
  let current: ReturnType<typeof owner> | undefined;
  let geometry: StagedGeometryPort | null = null;
  const emitted = new Set<string>();
  const staging = new ArrivalStaging({
    getGraph: () => current?.graph ?? null,
    getActivePageId: () => 'page',
    isEmitted: (id) => emitted.has(id),
    isGeometrySettled: () => true,
    canAdmit: () => true,
    getEditingNodeId: () => null,
    isGestureActive: () => false,
    requestFrame: () => {},
    markNodesDirty: () => {},
    getGeometry: () => (forceFallback ? null : geometry),
  });
  const staged = (current = owner(undefined, staging));
  geometry = wrapGeometry(staged.system.stagedGeometry);
  // These landings are an agent's writes, as the binding would classify them.
  const stopSources = staged.graph.subscribeAll(
    (_ids, batch) => staging.noteChanges(batch.facts, { kind: 'agent' }),
    { causal: true },
  );
  return {
    ...staged,
    staging,
    emitted,
    admit: () => staging.admit(drain(staged.graph), 'claimed'),
    push: () => {
      for (const id of staging.takeSlice()) emitted.add(id);
      return staging.takeReveal();
    },
    close: () => {
      stopSources();
      staging.dispose();
      staged.close();
    },
  };
}

describe('a landing in a Flex parent', () => {
  const column = (width: number, extra = {}) =>
    createNode('frame', {
      transform: { x: 0, y: 0, width, height: 10 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'vertical',
          sizing: { horizontal: 'fixed', vertical: 'hug' },
          distribution: { mode: 'packed', gap: 12 },
          padding: { top: 20, right: 24, bottom: 20, left: 16 },
          ...extra,
        },
      },
    });
  const fill = {
    ...DEFAULT_FLEX_ITEM_LAYOUT,
    sizing: { horizontal: 'fill' as const, vertical: 'hug' as const },
  };
  /** A screen with one section already in its flow. */
  function screen(graph: SceneGraph): void {
    graph.batchUpdate(() => {
      const page = column(800);
      page.id = 'screen';
      graph.addNode(page, null);
      const first = createNode('rect', {
        transform: { x: 0, y: 0, width: 40, height: 50 },
        layoutChild: {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { horizontal: 'fill', vertical: 'fixed' },
        },
      });
      first.id = 'first';
      graph.addNode(first, 'screen');
    });
  }
  function section(graph: SceneGraph, index?: number): void {
    graph.batchUpdate(() => {
      const root = column(100);
      root.components.layoutChild = { ...fill };
      root.id = 'section';
      graph.addNode(root, 'screen', index);
      for (let r = 0; r < 6; r += 1) {
        const row = column(30, {
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'hug' },
        });
        row.components.layoutChild = { ...fill };
        row.id = `row.${r}`;
        graph.addNode(row, 'section');
        for (let c = 0; c < 3; c += 1) {
          const cell = createNode('rect', {
            transform: { x: 0, y: 0, width: 10, height: 18 + r },
            layoutChild: {
              ...DEFAULT_FLEX_ITEM_LAYOUT,
              sizing: { horizontal: 'fill', vertical: 'fixed' },
            },
          });
          cell.id = `cell.${r}.${c}`;
          graph.addNode(cell, row.id);
        }
      }
    });
  }

  it('places a prepared section in the same frame that makes it visible', () => {
    const staged = withStaging();
    const reference = owner();
    try {
      for (const f of [staged, reference]) {
        screen(f.graph);
        settle(f, drain(f.graph));
      }
      for (const id of ['screen', 'first']) staged.emitted.add(id);
      section(reference.graph);
      settle(reference, drain(reference.graph));
      const landing = staged.staging.beginLanding({ pageId: 'page' });
      landing.claim(['section']);
      section(staged.graph);
      landing.end();
      const projected = new Set<string>();
      const project = staged.projection.project.bind(staged.projection);
      staged.projection.project = (read, options, graph) => {
        const result = project(read, options, graph);
        if (!staged.staging.isWireHidden('section'))
          for (const id of result.patches.keys()) projected.add(id);
        return result;
      };
      let revealed = false;
      let sentHidden = false;
      for (let frame = 0; frame < 100 && !revealed; frame += 1) {
        const dirty = staged.admit();
        staged.system.update(dirty);
        revealed = staged.push().includes('section');
        if (
          staged.emitted.has('section') &&
          staged.staging.isWireHidden('section')
        ) {
          sentHidden = true;
          expect(
            staged.local.getEffectiveNode('section')?.components.transform
              .width,
          ).toBe(800 - 24 - 16);
        }
        if (revealed) expect(dirty.nodes.has('screen')).toBe(true);
      }
      expect(sentHidden).toBe(true);
      expect(revealed).toBe(true);
      expect(
        staged.local.getEffectiveNode('section')?.components.transform.y,
      ).toBe(82);
      settle(staged, drain(staged.graph));
      expect(canonical(staged.graph)).toEqual(canonical(reference.graph));
      expect(effective(staged)).toEqual(effective(reference));
      // The section's own content was not laid out again.
      expect(
        [...projected].filter(
          (id) => id.startsWith('cell.') || id.startsWith('row.'),
        ),
      ).toEqual([]);
    } finally {
      staged.close();
      reference.close();
    }
  });

  it('keeps hidden sections out of the visible flow when a sibling changes', () => {
    const staged = withStaging();
    const reference = owner();
    try {
      for (const f of [staged, reference]) {
        screen(f.graph);
        const last = createNode('rect', {
          transform: { x: 0, y: 0, width: 40, height: 50 },
          layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
        });
        last.id = 'last';
        f.graph.addNode(last, 'screen');
        settle(f, drain(f.graph));
      }
      for (const id of ['screen', 'first', 'last']) staged.emitted.add(id);
      const landing = staged.staging.beginLanding({ pageId: 'page' });
      landing.claim(['section']);
      section(staged.graph, 1);
      staged.system.update(staged.admit());

      for (const f of [staged, reference])
        f.graph.updateComponent('first', 'transform', { height: 70 });
      staged.system.update(staged.admit());
      settle(reference, drain(reference.graph));

      expect(staged.staging.isWireHidden('section')).toBe(true);
      expect(staged.graph.getChildIds('screen')).toContain('section');
      expect(
        staged.local.getEffectiveNode('last')?.components.transform.y,
      ).toBe(102);
      expect(
        staged.local.getEffectiveNode('last')?.components.transform.y,
      ).toBe(reference.local.getEffectiveNode('last')?.components.transform.y);
      // The visual-only layout cannot publish temporary geometry to the document.
      expect(staged.graph.getNode('last')?.components.transform.y).toBe(82);
    } finally {
      staged.close();
      reference.close();
    }
  });

  it('places a released section while another section in the same flow is held', () => {
    const staged = withStaging();
    try {
      screen(staged.graph);
      settle(staged, drain(staged.graph));
      for (const id of ['screen', 'first']) staged.emitted.add(id);

      const add = (id: string, holdReveal: boolean) => {
        const handle = staged.staging.beginLanding({
          pageId: 'page',
          holdReveal,
        });
        const root = createNode('frame', {
          transform: { x: 0, y: 0, width: 100, height: 50 },
          layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
        });
        root.id = id;
        handle.claim([id]);
        staged.graph.addNode(root, 'screen');
        handle.end();
        staged.system.update(staged.admit());
        staged.push();
        return handle;
      };
      const held = add('held', true);
      add('later', false);

      let revealed = false;
      for (let frame = 0; frame < 100 && !revealed; frame += 1) {
        staged.system.update(staged.admit());
        revealed = staged.push().includes('later');
      }
      expect(revealed).toBe(true);
      expect(staged.staging.isWireHidden('held')).toBe(true);
      expect(
        staged.local.getEffectiveNode('later')?.components.transform.y,
      ).toBe(82);

      held.release();
      staged.system.update(staged.admit());
      expect(staged.push()).toContain('held');
      expect(
        staged.local.getEffectiveNode('held')?.components.transform.y,
      ).toBe(82);
      expect(
        staged.local.getEffectiveNode('later')?.components.transform.y,
      ).toBe(144);
    } finally {
      staged.close();
    }
  });

  it('reveals a hidden section without re-laying the flow it does not join', () => {
    const staged = withStaging();
    try {
      screen(staged.graph);
      settle(staged, drain(staged.graph));
      for (const id of ['screen', 'first']) staged.emitted.add(id);
      const landing = staged.staging.beginLanding({ pageId: 'page' });
      landing.claim(['section']);
      section(staged.graph);
      staged.graph.updateComponent('section', 'appearance', { visible: false });
      landing.end();
      let revealed = false;
      for (let frame = 0; frame < 100 && !revealed; frame += 1) {
        const dirty = staged.admit();
        expect(dirty.revealedFlexParents).toBeUndefined();
        staged.system.update(dirty);
        revealed = staged.push().includes('section');
      }
      expect(revealed).toBe(true);
      expect(
        staged.local.getEffectiveNode('first')?.components.transform.y,
      ).toBe(20);
    } finally {
      staged.close();
    }
  });

  it('lays out a staged root when admission falls back to the ordinary systems', () => {
    const staged = withStaging(true);
    try {
      const landing = staged.staging.beginLanding({ pageId: 'page' });
      landing.claim(['screen']);
      screen(staged.graph);
      landing.end();
      let revealed = false;
      for (let frame = 0; frame < 100 && !revealed; frame += 1) {
        staged.system.update(staged.admit());
        revealed = staged.push().includes('screen');
      }
      expect(revealed).toBe(true);
      expect(
        staged.local.getEffectiveNode('screen')?.components.transform.height,
      ).toBe(90);
    } finally {
      staged.close();
    }
  });

  it('allocates the cross extent without reading any sibling of the landing', () => {
    const fixture = owner();
    try {
      screen(fixture.graph);
      section(fixture.graph);
      const read = graphGeometryRead(fixture.graph);
      const getChildIds = vi.spyOn(read, 'getChildIds');
      expect(flexArrivalAllocation(read, 'section')).toEqual({ width: 760 });
      expect(getChildIds).not.toHaveBeenCalled();
    } finally {
      fixture.close();
    }
  });
});

describe('a staged landing outside any Flex parent', () => {
  it('is not laid out by a whole-scene projection while its own run prepares it', () => {
    const restart = vi.fn();
    let status: string | null = null;
    const staged = withStaging(false, (port) => ({
      ...port,
      // Every deadline already past: the run suspends at each pause point.
      step: (id, roots, members) => (status = port.step(id, roots, members, 0)),
      restart: (id) => {
        restart(id);
        port.restart(id);
      },
    }));
    try {
      const landing = staged.staging.beginLanding({ pageId: 'page' });
      landing.claim(['board']);
      const members = arriveColumns(staged.graph);
      landing.end();
      // Admitted, then its run starts on the next quiet frame.
      for (let frame = 0; frame < 3 && status === null; frame += 1)
        staged.system.update(staged.admit());
      expect(status).toBe('more');
      const before = canonical(staged.graph);

      const solved = new Set<string>();
      const project = staged.projection.project.bind(staged.projection);
      staged.projection.project = (read, options, graph) => {
        const result = project(read, options, graph);
        for (const id of result.patches.keys()) solved.add(id);
        return result;
      };
      // A whole-scene projection (a page opened, a full resync).
      staged.system.update(allDirty());
      expect([...solved].filter((id) => members.has(id))).toEqual([]);
      expect(canonical(staged.graph)).toEqual(before);

      // Its next frame finds nothing of the landing changed by someone else.
      staged.system.update(staged.admit());
      expect(restart).not.toHaveBeenCalled();
      expect(staged.staging.isStaged('board')).toBe(true);
    } finally {
      staged.close();
    }
  });
});
