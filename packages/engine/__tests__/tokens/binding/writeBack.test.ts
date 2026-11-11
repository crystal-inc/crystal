import { uniformValue, perCornerValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import {
  yXmlFragmentToProsemirrorJSON,
  prosemirrorJSONToYXmlFragment,
} from 'y-prosemirror';
import {
  writeResolvedValue,
  resolveAndWriteSource,
} from '../../../src/tokens/binding/writeBack';
import type { SceneGraph } from '../../../src/scene';
import {
  createStandaloneSceneGraph,
  createStandaloneTokenStore,
} from '../../../src/testing';
import { createNode } from '../../../src/nodes/factory';

import { DEFAULT_FLEX_LAYOUT } from '../../../src/layout/defaults';
import { type BuiltinEffect, type Fill, type Stroke, type Effect, type RGBA } from '@repo/paint';
import type { ParsedLiteral } from '../../../src/tokens/source/literalParsers';
import { textSchema } from '../../../src/nodes/text/schema';
import { parseTokenId } from '../../../src/tokens/identity';
import type { Token, ColorModifier } from '../../../src/tokens/types';
import { stripCollectionItemIds } from '../../_legacyCollectionRows';

/**
 * The Yjs-backed `SceneGraph` only serialises array collections
 * (fills/strokes/effects) at node creation time — `updateComponent(key)`
 * on those collections is intentionally a no-op (use
 * insertCollectionItem/updateCollectionItem/removeCollectionItem for
 * ongoing edits). These fixtures seed the initial state via the node
 * object passed to `addNode`, so tests run against the real production
 * graph rather than a parallel in-memory fixture. A seeded item WITHOUT a
 * `referenceId` becomes a LEGACY row (stored without one, as documents from
 * before ids were mandatory are) — the rows the "unstamped" cases exercise.
 */
function addRect(
  graph: SceneGraph,
  extras: { fills?: Fill[]; strokes?: Stroke[]; effects?: Effect[] } = {},
) {
  const node = createNode('rect', {
    transform: { x: 10, y: 20, width: 100, height: 50, rotation: 0 },
  });
  if (extras.fills) node.components.fills = { fills: extras.fills };
  if (extras.strokes) node.components.strokes = { strokes: extras.strokes };
  if (extras.effects) node.components.effects = { effects: extras.effects };
  graph.addNode(node);
  for (const [collection, items] of [
    ['fills', extras.fills],
    ['strokes', extras.strokes],
    ['effects', extras.effects],
  ] as const) {
    if (!items) continue;
    const keep = new Set(
      items.flatMap((item) => (item.referenceId ? [item.referenceId] : [])),
    );
    stripCollectionItemIds(graph, node.id, collection, keep);
  }
  return node.id;
}

const BLACK: RGBA = { r: 0, g: 0, b: 0, a: 1 };
const RED: RGBA = { r: 1, g: 0, b: 0, a: 1 };

// --- ParsedLiteral helpers ---

function dim(value: number): ParsedLiteral {
  return { type: 'dimension', value, unit: null };
}

function bool(value: boolean): ParsedLiteral {
  return { type: 'boolean', value };
}

function color(rgba: RGBA): ParsedLiteral {
  return { type: 'color', rgba };
}

describe('writeResolvedValue', () => {
  describe('transform', () => {
    it.each([
      [17, 41, -13],
      [-22, 9, 18],
    ])(
      'writes rotation %s -> %s through the real binding boundary without losing skew %s',
      (rotation, nextRotation, skew) => {
        const graph = createStandaloneSceneGraph();
        const node = createNode('rect', {
          transform: { x: 10, y: 20, width: 100, height: 50, rotation, skew },
        });
        graph.addNode(node);

        writeResolvedValue(
          graph,
          node.id,
          { kind: 'transform', field: 'rotation' },
          dim(nextRotation),
        );

        expect(graph.getNode(node.id)?.components.transform).toMatchObject({
          rotation: nextRotation,
          skew,
        });
      },
    );

    it('writes width', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph);
      writeResolvedValue(
        graph,
        id,
        { kind: 'transform', field: 'width' },
        dim(250),
      );
      expect(graph.getNode(id)?.components.transform.width).toBe(250);
    });

    it('writes x', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph);
      writeResolvedValue(graph, id, { kind: 'transform', field: 'x' }, dim(42));
      expect(graph.getNode(id)?.components.transform.x).toBe(42);
    });
  });

  describe('appearance', () => {
    it('writes opacity', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph);
      writeResolvedValue(
        graph,
        id,
        { kind: 'appearance', field: 'opacity' },
        dim(0.5),
      );
      expect(graph.getNode(id)?.components.appearance.opacity).toBe(0.5);
    });
  });

  describe('appearance-visibility', () => {
    it('writes visible', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph);
      writeResolvedValue(
        graph,
        id,
        { kind: 'appearance-visibility' },
        bool(false),
      );
      expect(graph.getNode(id)?.components.appearance.visible).toBe(false);
    });
  });

  describe('fill', () => {
    it('writes paint as solid color by referenceId', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        fills: [
          {
            paint: { type: 'solid', color: BLACK },
            opacity: 1,
            visible: true,
            referenceId: 'f1',
          },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'fill', fillKey: 'f1', field: 'paint' },
        color(RED),
      );

      const fill = graph.getNode(id)?.components.fills?.fills[0];
      expect(fill?.paint).toEqual({ type: 'solid', color: RED });
    });

    it('writes fill opacity by referenceId', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        fills: [
          {
            paint: { type: 'solid', color: BLACK },
            opacity: 1,
            visible: true,
            referenceId: 'f1',
          },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'fill', fillKey: 'f1', field: 'opacity' },
        dim(0.3),
      );

      expect(graph.getNode(id)?.components.fills?.fills[0]?.opacity).toBe(0.3);
    });

    it('does not change fills without matching referenceId', () => {
      const graph = createStandaloneSceneGraph();
      const originalFill: Fill = {
        paint: { type: 'solid', color: BLACK },
        opacity: 1,
        visible: true,
        referenceId: 'f2',
      };
      const id = addRect(graph, { fills: [originalFill] });

      writeResolvedValue(
        graph,
        id,
        { kind: 'fill', fillKey: 'f1', field: 'paint' },
        color(RED),
      );

      const fill = graph.getNode(id)?.components.fills?.fills[0];
      expect(fill?.paint).toEqual(originalFill.paint);
    });
  });

  describe('stroke', () => {
    it('writes stroke paint by referenceId', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        strokes: [
          {
            paint: { type: 'solid', color: BLACK },
            weight: uniformValue(1),
            opacity: 1,
            position: 'center',
            visible: true,
            referenceId: 's1',
          },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'stroke', strokeKey: 's1', field: 'paint' },
        color(RED),
      );

      const stroke = graph.getNode(id)?.components.strokes?.strokes[0];
      expect(stroke?.paint).toEqual({ type: 'solid', color: RED });
    });

    it('writes stroke width by referenceId', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        strokes: [
          {
            paint: { type: 'solid', color: BLACK },
            weight: uniformValue(1),
            opacity: 1,
            position: 'center',
            visible: true,
            referenceId: 's1',
          },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'stroke', strokeKey: 's1', field: 'width' },
        dim(5),
      );

      expect(graph.getNode(id)?.components.strokes?.strokes[0]?.weight).toEqual(
        uniformValue(5),
      );
    });

    it('writes stroke opacity by referenceId', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        strokes: [
          {
            paint: { type: 'solid', color: BLACK },
            weight: uniformValue(1),
            opacity: 1,
            position: 'center',
            visible: true,
            referenceId: 's1',
          },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'stroke', strokeKey: 's1', field: 'opacity' },
        dim(0.7),
      );

      expect(graph.getNode(id)?.components.strokes?.strokes[0]?.opacity).toBe(
        0.7,
      );
    });

    it('self-heals: writes stroke width onto an UNSTAMPED stroke, adopting the target key', () => {
      // A fresh stroke has no referenceId; the panel addresses it with a
      // fabricated key. Without the self-heal the lookup misses and the write
      // is dropped (the reported "typed width reverts to 1" bug).
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        strokes: [
          {
            paint: { type: 'solid', color: BLACK },
            weight: uniformValue(1),
            opacity: 1,
            position: 'center',
            visible: true,
          },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'stroke', strokeKey: 'fabricated', field: 'width' },
        dim(8),
      );

      const stroke = graph.getNode(id)?.components.strokes?.strokes[0];
      expect(stroke?.weight).toEqual(uniformValue(8));
      // The item adopted the target key so subsequent lookups stay stable.
      expect(stroke?.referenceId).toBe('fabricated');
    });
  });

  describe('effect', () => {
    it('writes effect color by referenceId', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        effects: [
          {
            type: 'dropShadow',
            visible: true,
            radius: 4,
            color: { r: 0, g: 0, b: 0, a: 0.25 },
            offset: { x: 0, y: 4 },
            referenceId: 'e1',
          },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'effect', effectKey: 'e1', field: 'color' },
        color(RED),
      );

      expect((graph.getNode(id)?.components.effects?.effects[0] as BuiltinEffect | undefined)?.color).toEqual(
        RED,
      );
    });

    it('writes effect radius by referenceId', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        effects: [
          { type: 'dropShadow', visible: true, radius: 4, referenceId: 'e1' },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'effect', effectKey: 'e1', field: 'radius' },
        dim(12),
      );

      expect((graph.getNode(id)?.components.effects?.effects[0] as BuiltinEffect | undefined)?.radius).toBe(
        12,
      );
    });

    it('writes effect offsetX by referenceId', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        effects: [
          {
            type: 'dropShadow',
            visible: true,
            radius: 4,
            offset: { x: 0, y: 4 },
            referenceId: 'e1',
          },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'effect', effectKey: 'e1', field: 'offsetX' },
        dim(10),
      );

      const effect = graph.getNode(id)?.components.effects?.effects[0] as
        | BuiltinEffect
        | undefined;
      expect(effect?.offset?.x).toBe(10);
      expect(effect?.offset?.y).toBe(4);
    });

    it('writes effect offsetY with no existing offset (defaults x to 0)', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        effects: [
          { type: 'blur', visible: true, radius: 4, referenceId: 'e1' },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'effect', effectKey: 'e1', field: 'offsetY' },
        dim(8),
      );

      const effect = graph.getNode(id)?.components.effects?.effects[0] as
        | BuiltinEffect
        | undefined;
      expect(effect?.offset).toEqual({ x: 0, y: 8 });
    });

    it('writes effect spread by referenceId', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        effects: [
          { type: 'dropShadow', visible: true, radius: 4, referenceId: 'e1' },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'effect', effectKey: 'e1', field: 'spread' },
        dim(3),
      );

      expect((graph.getNode(id)?.components.effects?.effects[0] as BuiltinEffect | undefined)?.spread).toBe(3);
    });

    it('does not change effects without matching referenceId', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        effects: [
          { type: 'dropShadow', visible: true, radius: 4, referenceId: 'e2' },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'effect', effectKey: 'e1', field: 'radius' },
        dim(99),
      );

      expect((graph.getNode(id)?.components.effects?.effects[0] as BuiltinEffect | undefined)?.radius).toBe(4);
    });
  });

  // Regression: the write-back mis-targeted the WRONG collection item when
  // several were still unstamped. Each property-panel row addresses its item
  // with its OWN fabricated key (`useStableTargetKey`); `ensureReferenceId`
  // used to stamp the FIRST unstamped item, so typing into the SECOND row of a
  // node with two fresh (unstamped) strokes landed the value on the FIRST
  // stroke. The panel now passes the row's positional `itemIndex` on the
  // target, which routes the stamp + write to the exact item.
  describe('collection mis-targeting: itemIndex routes to the addressed item', () => {
    const solid = { type: 'solid' as const, color: BLACK };

    it('stroke: writing the SECOND unstamped stroke lands on strokes[1], NOT strokes[0]', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        strokes: [
          {
            paint: solid,
            weight: uniformValue(1),
            opacity: 1,
            position: 'center',
            visible: true,
          },
          {
            paint: solid,
            weight: uniformValue(2),
            opacity: 1,
            position: 'center',
            visible: true,
          },
        ],
      });

      // Address the SECOND stroke with its fabricated key + positional hint.
      writeResolvedValue(
        graph,
        id,
        { kind: 'stroke', strokeKey: 'kB', field: 'width', itemIndex: 1 },
        dim(999),
      );

      const strokes = graph.getNode(id)!.components.strokes!.strokes;
      expect(strokes[1]?.weight).toEqual(uniformValue(999)); // addressed item got the value
      expect(strokes[0]?.weight).toEqual(uniformValue(1)); // sibling UNTOUCHED
      expect(strokes[1]?.referenceId).toBe('kB'); // addressed item adopted the key
      expect(strokes[0]?.referenceId).toBeUndefined(); // sibling NOT mis-stamped
    });

    it('fill: writing the SECOND unstamped fill lands on fills[1], NOT fills[0]', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        fills: [
          { paint: solid, opacity: 1, visible: true },
          { paint: solid, opacity: 0.5, visible: true },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'fill', fillKey: 'fB', field: 'opacity', itemIndex: 1 },
        dim(0.2),
      );

      const fills = graph.getNode(id)!.components.fills!.fills;
      expect(fills[1]?.opacity).toBe(0.2);
      expect(fills[0]?.opacity).toBe(1);
      expect(fills[1]?.referenceId).toBe('fB');
      expect(fills[0]?.referenceId).toBeUndefined();
    });

    it('effect: writing the SECOND unstamped effect lands on effects[1], NOT effects[0]', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        effects: [
          { type: 'dropShadow', visible: true, radius: 4 },
          { type: 'dropShadow', visible: true, radius: 8 },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'effect', effectKey: 'eB', field: 'radius', itemIndex: 1 },
        dim(12),
      );

      const effects = graph.getNode(id)!.components.effects!.effects;
      expect((effects[1] as BuiltinEffect | undefined)?.radius).toBe(12);
      expect((effects[0] as BuiltinEffect | undefined)?.radius).toBe(4);
      expect(effects[1]?.referenceId).toBe('eB');
      expect(effects[0]?.referenceId).toBeUndefined();
    });

    it('in-order writes to two unstamped strokes each land on their own item', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        strokes: [
          {
            paint: solid,
            weight: uniformValue(1),
            opacity: 1,
            position: 'center',
            visible: true,
          },
          {
            paint: solid,
            weight: uniformValue(2),
            opacity: 1,
            position: 'center',
            visible: true,
          },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'stroke', strokeKey: 'kA', field: 'width', itemIndex: 0 },
        dim(10),
      );
      writeResolvedValue(
        graph,
        id,
        { kind: 'stroke', strokeKey: 'kB', field: 'width', itemIndex: 1 },
        dim(20),
      );

      const strokes = graph.getNode(id)!.components.strokes!.strokes;
      expect(strokes[0]?.weight).toEqual(uniformValue(10));
      expect(strokes[1]?.weight).toEqual(uniformValue(20));
      expect(strokes[0]?.referenceId).toBe('kA');
      expect(strokes[1]?.referenceId).toBe('kB');
    });

    it('no itemIndex → first-unstamped fallback (single-item self-heal, 8291d49a, unchanged)', () => {
      // Guards the 8291d49a single-stroke path: with ONE unstamped stroke and
      // no positional hint, the write still self-heals onto strokes[0].
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        strokes: [
          {
            paint: solid,
            weight: uniformValue(1),
            opacity: 1,
            position: 'center',
            visible: true,
          },
        ],
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'stroke', strokeKey: 'sole', field: 'width' },
        dim(7),
      );

      const strokes = graph.getNode(id)!.components.strokes!.strokes;
      expect(strokes[0]?.weight).toEqual(uniformValue(7));
      expect(strokes[0]?.referenceId).toBe('sole');
    });
  });

  describe('cornerRadius', () => {
    it('writes all as number', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph);
      writeResolvedValue(
        graph,
        id,
        { kind: 'cornerRadius', field: 'all' },
        dim(16),
      );
      expect(graph.getNode(id)?.components.cornerRadius?.cornerRadius).toEqual(
        uniformValue(16),
      );
    });

    it('converts number to tuple when writing individual corner', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'cornerRadius', {
        cornerRadius: uniformValue(0),
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'cornerRadius', field: 'topLeft' },
        dim(8),
      );

      expect(graph.getNode(id)?.components.cornerRadius?.cornerRadius).toEqual(
        perCornerValue({
          topLeft: 8,
          topRight: 0,
          bottomRight: 0,
          bottomLeft: 0,
        }),
      );
    });

    it('preserves existing tuple when writing individual corner', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'cornerRadius', {
        cornerRadius: perCornerValue({
          topLeft: 4,
          topRight: 8,
          bottomRight: 12,
          bottomLeft: 16,
        }),
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'cornerRadius', field: 'bottomRight' },
        dim(99),
      );

      expect(graph.getNode(id)?.components.cornerRadius?.cornerRadius).toEqual(
        perCornerValue({
          topLeft: 4,
          topRight: 8,
          bottomRight: 99,
          bottomLeft: 16,
        }),
      );
    });

    it('writes topRight corner', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'cornerRadius', {
        cornerRadius: uniformValue(5),
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'cornerRadius', field: 'topRight' },
        dim(20),
      );

      expect(graph.getNode(id)?.components.cornerRadius?.cornerRadius).toEqual(
        perCornerValue({
          topLeft: 5,
          topRight: 20,
          bottomRight: 5,
          bottomLeft: 5,
        }),
      );
    });

    it('writes bottomLeft corner', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph);
      graph.updateComponent(id, 'cornerRadius', {
        cornerRadius: uniformValue(0),
      });

      writeResolvedValue(
        graph,
        id,
        { kind: 'cornerRadius', field: 'bottomLeft' },
        dim(10),
      );

      expect(graph.getNode(id)?.components.cornerRadius?.cornerRadius).toEqual(
        perCornerValue({
          topLeft: 0,
          topRight: 0,
          bottomRight: 0,
          bottomLeft: 10,
        }),
      );
    });

    it('clamps negative resolved radii at the canonical model boundary', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph);

      writeResolvedValue(
        graph,
        id,
        { kind: 'cornerRadius', field: 'all' },
        dim(-5),
      );

      expect(graph.getNode(id)?.components.cornerRadius?.cornerRadius).toEqual(
        uniformValue(0),
      );
    });
  });

  // Text binding assertions (fontSize, content, textCase, fontFamily) are covered
  // by the 'writeResolvedValue — text targets' describe block at the bottom of
  // this file, which uses the new PM-doc-backed TextComponent shape.

  describe('layout', () => {
    function addFrameWithLayout(graph: SceneGraph) {
      const node = createNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      });
      graph.addNode(node);
      graph.updateComponent(node.id, 'children', {
        flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: 'horizontal' },
      });
      return node.id;
    }

    it('writes layout.paddingTop into ChildrenComponent.flexLayout', () => {
      const graph = createStandaloneSceneGraph();
      const id = addFrameWithLayout(graph);
      writeResolvedValue(
        graph,
        id,
        { kind: 'layout', field: 'paddingTop' },
        dim(16),
      );
      expect(
        graph.getNode(id)?.components.children?.flexLayout?.padding.top,
      ).toBe(16);
    });

    it('writes all 5 layout fields', () => {
      const fields = [
        'paddingTop',
        'paddingRight',
        'paddingBottom',
        'paddingLeft',
        'gap',
      ] as const;
      for (const [i, field] of fields.entries()) {
        const graph = createStandaloneSceneGraph();
        const id = addFrameWithLayout(graph);
        const value = (i + 1) * 4;
        writeResolvedValue(graph, id, { kind: 'layout', field }, dim(value));
        const layout = graph.getNode(id)?.components.children?.flexLayout;
        const actual =
          field === 'gap'
            ? layout?.distribution.gap
            : layout?.padding[
                field.slice('padding'.length).toLowerCase() as
                  | 'top'
                  | 'right'
                  | 'bottom'
                  | 'left'
              ];
        expect(actual).toBe(value);
      }
    });

    it('preserves other layout fields when writing one', () => {
      const graph = createStandaloneSceneGraph();
      const id = addFrameWithLayout(graph);
      writeResolvedValue(graph, id, { kind: 'layout', field: 'gap' }, dim(12));
      const layout = graph.getNode(id)?.components.children?.flexLayout;
      expect(layout?.distribution.gap).toBe(12);
      expect(layout?.direction).toBe('horizontal');
      expect(layout?.padding.top).toBe(DEFAULT_FLEX_LAYOUT.padding.top);
    });

    it('layout writeBack no-ops when frame has no auto-layout', () => {
      const graph = createStandaloneSceneGraph();
      const node = createNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      });
      graph.addNode(node);
      const v = graph.getVersion();

      writeResolvedValue(
        graph,
        node.id,
        { kind: 'layout', field: 'paddingTop' },
        dim(16),
      );

      expect(graph.getVersion()).toBe(v);
      expect(
        graph.getNode(node.id)?.components.children?.flexLayout,
      ).toBeFalsy();
    });

    it('layout writeBack no-ops on a node without children component', () => {
      const graph = createStandaloneSceneGraph();
      const node = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      });
      graph.addNode(node);
      const v = graph.getVersion();

      writeResolvedValue(
        graph,
        node.id,
        { kind: 'layout', field: 'gap' },
        dim(8),
      );

      expect(graph.getVersion()).toBe(v);
    });
  });

  describe('borderSide (scaffold)', () => {
    it('borderSide writeBack is a no-op', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph);
      const v = graph.getVersion();

      writeResolvedValue(
        graph,
        id,
        { kind: 'borderSide', side: 'top', aspect: 'width' },
        dim(2),
      );

      expect(graph.getVersion()).toBe(v);
    });
  });

  describe('transform.rotation + layout bounds', () => {
    it('writes transform.rotation', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph);
      writeResolvedValue(
        graph,
        id,
        { kind: 'transform', field: 'rotation' },
        dim(45),
      );
      expect(graph.getNode(id)?.components.transform.rotation).toBe(45);
    });

    it('writes physical min/max bounds without replacing sibling bounds', () => {
      const graph = createStandaloneSceneGraph();
      const node = createNode('rect', {
        transform: { x: 10, y: 20, width: 100, height: 50, rotation: 0 },
        layoutChild: {
          sizing: { horizontal: 'fill', vertical: 'fixed' },
          participation: 'flow',
          bounds: {
            horizontal: { max: 200 },
            vertical: { min: 10 },
          },
        },
      });
      graph.addNode(node);

      writeResolvedValue(
        graph,
        node.id,
        { kind: 'transform', field: 'minWidth' },
        dim(50),
      );
      writeResolvedValue(
        graph,
        node.id,
        { kind: 'transform', field: 'maxHeight' },
        dim(500),
      );

      expect(graph.getNode(node.id)?.components.layoutChild?.bounds).toEqual({
        horizontal: { min: 50, max: 200 },
        vertical: { min: 10, max: 500 },
      });
    });
  });

  describe('edge cases', () => {
    it('is a no-op for missing node', () => {
      const graph = createStandaloneSceneGraph();
      writeResolvedValue(
        graph,
        'nonexistent',
        { kind: 'transform', field: 'width' },
        dim(100),
      );
    });

    it('is a no-op for fill target on node without fills', () => {
      const graph = createStandaloneSceneGraph();
      const node = createNode('line', {
        transform: { x: 0, y: 0, width: 100, height: 0, rotation: 0 },
      });
      graph.addNode(node);
      const v = graph.getVersion();

      writeResolvedValue(
        graph,
        node.id,
        { kind: 'fill', fillKey: 'f1', field: 'paint' },
        color(RED),
      );

      expect(graph.getVersion()).toBe(v);
    });

    it('is a no-op for stroke target on node without strokes', () => {
      const graph = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      });
      graph.addNode(node);
      const v = graph.getVersion();

      writeResolvedValue(
        graph,
        node.id,
        { kind: 'stroke', strokeKey: 's1', field: 'width' },
        dim(5),
      );

      expect(graph.getVersion()).toBe(v);
    });

    it('is a no-op for effect target on node without effects component', () => {
      const graph = createStandaloneSceneGraph();
      const node = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      });
      graph.addNode(node);
      graph.removeComponent(node.id, 'effects');
      const v = graph.getVersion();

      writeResolvedValue(
        graph,
        node.id,
        { kind: 'effect', effectKey: 'e1', field: 'radius' },
        dim(10),
      );

      expect(graph.getVersion()).toBe(v);
    });
  });
});

/**
 * Creates a text node and optionally seeds the PM fragment with a paragraph
 * containing a 'Hello' text run so addMark has a non-zero range to stamp.
 *
 * Seeding happens via `updateComponent('text', { doc: ... })` after addNode so
 * the fragment written is the one embedded in the graph's Y.Doc (the factory's
 * temp-Y.Doc fragment is round-tripped on addNode into a new fragment owned by
 * the graph; modifying the factory fragment afterwards would have no effect).
 */
function addTextNode(graph: SceneGraph, withContent = false): string {
  const node = createNode('text', {
    transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
  });
  graph.addNode(node);

  if (withContent) {
    // Build a replacement Y.XmlFragment (in its own Y.Doc — required by Yjs)
    // containing 'Hello', then hand it to updateComponent so the graph's
    // writeTextPartial round-trips it into the graph's own Y.Doc fragment.
    const tmpDoc = new Y.Doc();
    const tmpFragment = tmpDoc.get('f', Y.XmlFragment);
    const docJson = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { textAlign: 'left', paragraphSpacing: 0 },
          content: [{ type: 'text', text: 'Hello' }],
        },
      ],
    };
    prosemirrorJSONToYXmlFragment(textSchema, docJson, tmpFragment);
    graph.updateComponent(node.id, 'text', { doc: tmpFragment });
  }

  return node.id;
}

describe('writeResolvedValue — text targets', () => {
  it('writes fontSize value and tokenRef to text marks', () => {
    const graph = createStandaloneSceneGraph();
    // Seed a text run so addMark actually has content to stamp.
    const id = addTextNode(graph, true);

    writeResolvedValue(
      graph,
      id,
      { kind: 'text', field: 'fontSize' },
      { type: 'dimension', value: 24, unit: 'px' } as ParsedLiteral,
      16,
      'var.headline.size',
    );

    const node = graph.getNode(id);
    if (!node || !node.components.text) throw new Error('text not present');
    const json = yXmlFragmentToProsemirrorJSON(node.components.text.doc);

    // Walk the PM JSON to find the text run and confirm the fontSize mark was applied
    // with the correct value and tokenRef.
    const paragraph = json.content?.[0];
    const textRun = paragraph?.content?.[0];
    expect(textRun?.text).toBe('Hello');
    const fontSizeMark = textRun?.marks?.find(
      (m: { type: string; attrs?: Record<string, unknown> }) =>
        m.type === 'fontSize',
    );
    expect(fontSizeMark).toBeDefined();
    expect(fontSizeMark?.attrs?.value).toBe(24);
    expect(fontSizeMark?.attrs?.tokenRef).toBe('var.headline.size');
  });

  it('clamps an out-of-range bound fontSize and keeps its tokenRef', () => {
    const graph = createStandaloneSceneGraph();
    const id = addTextNode(graph, true);

    writeResolvedValue(
      graph,
      id,
      { kind: 'text', field: 'fontSize' },
      { type: 'dimension', value: 200_000, unit: 'px' } as ParsedLiteral,
      16,
      'var.display.size',
    );

    const node = graph.getNode(id);
    if (!node || !node.components.text) throw new Error('text not present');
    const json = yXmlFragmentToProsemirrorJSON(node.components.text.doc);
    const fontSizeMark = json.content?.[0]?.content?.[0]?.marks?.find(
      (mark: { type: string }) => mark.type === 'fontSize',
    );
    expect(fontSizeMark?.attrs).toMatchObject({
      value: 100_000,
      tokenRef: 'var.display.size',
    });
  });

  it('writes textCase mark directly — no engineField translation after the rename', () => {
    const graph = createStandaloneSceneGraph();
    const id = addTextNode(graph, true);

    writeResolvedValue(
      graph,
      id,
      { kind: 'text', field: 'textCase' },
      { type: 'string', value: 'upper' } as ParsedLiteral,
      16,
      'var.case',
    );

    const node = graph.getNode(id);
    if (!node || !node.components.text) throw new Error('text not present');
    const json = yXmlFragmentToProsemirrorJSON(node.components.text.doc);
    const textRun = json.content?.[0]?.content?.[0];
    const textCaseMark = textRun?.marks?.find(
      (m: { type: string; attrs?: Record<string, unknown> }) =>
        m.type === 'textCase',
    );
    expect(textCaseMark).toBeDefined();
    expect(textCaseMark?.attrs?.value).toBe('upper');
    expect(textCaseMark?.attrs?.tokenRef).toBe('var.case');

    // The retired textTransform mark must NOT appear.
    const textTransformMark = textRun?.marks?.find(
      (m: { type: string; attrs?: Record<string, unknown> }) =>
        m.type === 'textTransform',
    );
    expect(textTransformMark).toBeUndefined();
  });

  it('lineHeight: writes tagged-union value (auto / px / percent) per literal unit', () => {
    const graph = createStandaloneSceneGraph();
    const id = addTextNode(graph, true);
    const readMark = () => {
      const node = graph.getNode(id);
      if (!node || !node.components.text) throw new Error('text not present');
      const json = yXmlFragmentToProsemirrorJSON(node.components.text.doc);
      const textRun = json.content?.[0]?.content?.[0];
      return textRun?.marks?.find(
        (m: { type: string; attrs?: Record<string, unknown> }) =>
          m.type === 'lineHeight',
      )?.attrs?.value;
    };

    // 'auto' string → { unit: 'auto' }
    writeResolvedValue(
      graph,
      id,
      { kind: 'text', field: 'lineHeight' },
      { type: 'string', value: 'auto' } as ParsedLiteral,
      16,
      null,
    );
    expect(readMark()).toEqual({ unit: 'auto' });

    // px dimension → { unit: 'px', value }
    writeResolvedValue(
      graph,
      id,
      { kind: 'text', field: 'lineHeight' },
      { type: 'dimension', value: 28, unit: 'px' } as ParsedLiteral,
      16,
      null,
    );
    expect(readMark()).toEqual({ unit: 'px', value: 28 });

    // percent dimension → { unit: 'percent', value } (raw percent, NOT
    // divided by 100 — narrowToTaggedDimension preserves the user-facing
    // number).
    writeResolvedValue(
      graph,
      id,
      { kind: 'text', field: 'lineHeight' },
      { type: 'dimension', value: 150, unit: '%' } as ParsedLiteral,
      16,
      null,
    );
    expect(readMark()).toEqual({ unit: 'percent', value: 150 });

    // rem → px (multiplied by baseFontSize)
    writeResolvedValue(
      graph,
      id,
      { kind: 'text', field: 'lineHeight' },
      { type: 'dimension', value: 2, unit: 'rem' } as ParsedLiteral,
      16,
      null,
    );
    expect(readMark()).toEqual({ unit: 'px', value: 32 });
  });

  it('letterSpacing: writes tagged union, never accepts auto (not in units list)', () => {
    const graph = createStandaloneSceneGraph();
    const id = addTextNode(graph, true);
    const readMark = () => {
      const node = graph.getNode(id);
      if (!node || !node.components.text) throw new Error('text not present');
      const json = yXmlFragmentToProsemirrorJSON(node.components.text.doc);
      const textRun = json.content?.[0]?.content?.[0];
      return textRun?.marks?.find(
        (m: { type: string; attrs?: Record<string, unknown> }) =>
          m.type === 'letterSpacing',
      )?.attrs?.value;
    };

    // px / percent ride normally.
    writeResolvedValue(
      graph,
      id,
      { kind: 'text', field: 'letterSpacing' },
      { type: 'dimension', value: 1.5, unit: 'px' } as ParsedLiteral,
      16,
      null,
    );
    expect(readMark()).toEqual({ unit: 'px', value: 1.5 });

    writeResolvedValue(
      graph,
      id,
      { kind: 'text', field: 'letterSpacing' },
      { type: 'dimension', value: 5, unit: '%' } as ParsedLiteral,
      16,
      null,
    );
    expect(readMark()).toEqual({ unit: 'percent', value: 5 });

    // 'auto' string isn't in letterSpacing's units list → falls back to the
    // px-zero default rather than emitting a shape the renderer would
    // mis-handle.
    writeResolvedValue(
      graph,
      id,
      { kind: 'text', field: 'letterSpacing' },
      { type: 'string', value: 'auto' } as ParsedLiteral,
      16,
      null,
    );
    expect(readMark()).toEqual({ unit: 'px', value: 0 });
  });
});

/** Read a text mark's `value` attr off the first run of a text node's PM doc. */
function readTextMarkValue(
  graph: SceneGraph,
  id: string,
  markType: string,
): unknown {
  const node = graph.getNode(id);
  if (!node || !node.components.text) throw new Error('text not present');
  const json = yXmlFragmentToProsemirrorJSON(node.components.text.doc);
  const textRun = json.content?.[0]?.content?.[0];
  return textRun?.marks?.find(
    (m: { type: string; attrs?: Record<string, unknown> }) =>
      m.type === markType,
  )?.attrs?.value;
}

describe('resolveAndWriteSource', () => {
  describe('atomic path', () => {
    it('resolves a reference-free expression and writes the result', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph);

      const ok = resolveAndWriteSource(
        graph,
        id,
        { kind: 'transform', field: 'width' },
        '25 + 3',
        new Map(),
        16,
      );

      expect(ok).toBe(true);
      expect(graph.getNode(id)?.components.transform.width).toBe(28);
    });

    it('resolves a rem literal against baseFontSize', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph);

      const ok = resolveAndWriteSource(
        graph,
        id,
        { kind: 'transform', field: 'width' },
        '1rem',
        new Map(),
        16,
      );

      expect(ok).toBe(true);
      expect(graph.getNode(id)?.components.transform.width).toBe(16);
    });

    it('keeps percent fidelity on a tagged-unit text field (120% stays percent)', () => {
      const graph = createStandaloneSceneGraph();
      const id = addTextNode(graph, true);

      const ok = resolveAndWriteSource(
        graph,
        id,
        { kind: 'text', field: 'lineHeight' },
        '120%',
        new Map(),
        16,
      );

      expect(ok).toBe(true);
      // The whole point of resolveAndWriteSource: the unit is preserved all the
      // way to the single narrow inside writeResolvedValue, so 120% lands as a
      // percent mark — NOT the lossy { unit: 'px', value: 1.2 } the old
      // resolved-value roundtrip produced.
      expect(readTextMarkValue(graph, id, 'lineHeight')).toEqual({
        unit: 'percent',
        value: 120,
      });
    });

    it('applies a color modifier to a resolved color literal', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        fills: [
          {
            paint: { type: 'solid', color: BLACK },
            opacity: 1,
            visible: true,
            referenceId: 'f1',
          },
        ],
      });

      const modifier: ColorModifier = {
        type: 'darken',
        value: '0.1',
        space: 'srgb',
      };
      const ok = resolveAndWriteSource(
        graph,
        id,
        { kind: 'fill', fillKey: 'f1', field: 'paint' },
        '#808080ff',
        new Map(),
        16,
        modifier,
      );

      expect(ok).toBe(true);
      const fill = graph.getNode(id)?.components.fills?.fills[0];
      const paint = fill?.paint;
      if (!paint || paint.type !== 'solid')
        throw new Error('expected solid paint');
      // Darken lowers OKLCH lightness, so every RGB channel ends up below the
      // mid-grey 0x80 (≈0.502) starting point.
      expect(paint.color.r).toBeLessThan(0.502);
      expect(paint.color.g).toBeLessThan(0.502);
      expect(paint.color.b).toBeLessThan(0.502);
    });

    it('preserves a referenced Color Token modifier before applying the binding modifier', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph, {
        fills: [
          {
            paint: { type: 'solid', color: BLACK },
            opacity: 1,
            visible: true,
            referenceId: 'f1',
          },
        ],
      });
      const context = new Map<string, Token>([
        [
          'base',
          {
            name: 'base',
            path: 'base',
            type: 'color',
            value: {
              type: 'color',
              source: '#ff0000ff',
              modifier: { type: 'alpha', value: '0.4', space: 'srgb' },
            },
          },
        ],
        [
          'alias',
          {
            name: 'alias',
            path: 'alias',
            type: 'color',
            value: { type: 'color', source: '{base}' },
          },
        ],
      ]);

      const ok = resolveAndWriteSource(
        graph,
        id,
        { kind: 'fill', fillKey: 'f1', field: 'paint' },
        '{alias}',
        context,
        16,
        { type: 'alpha', value: '0.7', space: 'srgb' },
      );

      expect(ok).toBe(true);
      expect(graph.getNode(id)?.components.fills?.fills[0]?.paint).toEqual({
        type: 'solid',
        color: { r: 1, g: 0, b: 0, a: 0.7 },
      });
    });

    it('returns false (writes nothing) when the source cannot be resolved', () => {
      const graph = createStandaloneSceneGraph();
      const id = addRect(graph);
      const v = graph.getVersion();

      const ok = resolveAndWriteSource(
        graph,
        id,
        { kind: 'transform', field: 'width' },
        '{missing.token}',
        new Map(),
        16,
      );

      expect(ok).toBe(false);
      expect(graph.getVersion()).toBe(v);
    });
  });

  describe('composite path (subField)', () => {
    it('picks the subField off a resolved typography composite and writes it', () => {
      const graph = createStandaloneSceneGraph();
      const id = addTextNode(graph, true);

      const store = createStandaloneTokenStore();
      store.addSet({ id: 's', name: 'Set', tokens: {} });
      const typographyVar: Token = {
        name: 'Body',
        type: 'typography',
        value: {
          type: 'typography',
          parts: {
            fontFamily: 'Inter',
            fontSize: '18',
            fontWeight: '400',
            lineHeight: '24',
            letterSpacing: '0',
          },
        },
      };
      const tokenId = parseTokenId('var-type-body');
      store.setToken('s', tokenId, {
        ...typographyVar,
        id: tokenId,
        setId: 's',
        path: 'type.body',
      });

      const ok = resolveAndWriteSource(
        graph,
        id,
        { kind: 'text', field: 'fontSize' },
        '{type.body}',
        store.getFlatContext(),
        16,
        undefined,
        'fontSize',
      );

      expect(ok).toBe(true);
      expect(readTextMarkValue(graph, id, 'fontSize')).toBe(18);
    });

    it('preserves typography units and paragraph indent from authored parts', () => {
      const graph = createStandaloneSceneGraph();
      const id = addTextNode(graph, true);
      const store = createStandaloneTokenStore();
      store.addSet({ id: 's', name: 'Set', tokens: {} });
      const tokenId = parseTokenId('var-type-unitful');
      store.setToken('s', tokenId, {
        id: tokenId,
        setId: 's',
        path: 'type.unitful',
        name: 'Unitful',
        type: 'typography',
        value: {
          type: 'typography',
          parts: {
            fontFamily: 'Inter',
            fontSize: '18px',
            fontWeight: '400',
            lineHeight: '120%',
            letterSpacing: '5%',
            paragraphIndent: '-0.5rem',
          },
        },
      });
      const context = store.getFlatContext();

      expect(
        resolveAndWriteSource(
          graph,
          id,
          { kind: 'text', field: 'lineHeight' },
          '{type.unitful}',
          context,
          20,
          undefined,
          'lineHeight',
        ),
      ).toBe(true);
      expect(
        resolveAndWriteSource(
          graph,
          id,
          { kind: 'text', field: 'letterSpacing' },
          '{type.unitful}',
          context,
          20,
          undefined,
          'letterSpacing',
        ),
      ).toBe(true);
      expect(
        resolveAndWriteSource(
          graph,
          id,
          { kind: 'text', field: 'paragraphIndent' },
          '{type.unitful}',
          context,
          20,
          undefined,
          'paragraphIndent',
        ),
      ).toBe(true);

      expect(readTextMarkValue(graph, id, 'lineHeight')).toEqual({
        unit: 'percent',
        value: 120,
      });
      expect(readTextMarkValue(graph, id, 'letterSpacing')).toEqual({
        unit: 'percent',
        value: 5,
      });
      const node = graph.getNode(id);
      if (!node?.components.text) throw new Error('text not present');
      const json = yXmlFragmentToProsemirrorJSON(node.components.text.doc);
      expect(json.content?.[0]?.attrs?.paragraphIndent).toBe(-10);
    });
  });
});
