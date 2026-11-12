import { describe, expect, it } from 'vitest';
import { BLEND_MODES, createColorStop } from '@repo/paint';
import {
  createStandaloneSceneGraph,
  createTestNode as createNode,
} from '../../src/testing';
import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
  parseNativeSceneSnapshot,
} from '../../src/serialization';

function rectWith(
  components: Record<string, unknown>,
  id = 'rect',
): { graph: ReturnType<typeof createStandaloneSceneGraph>; id: string } {
  const graph = createStandaloneSceneGraph();
  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width: 10, height: 10 },
    ...components,
  } as never);
  rect.id = id;
  graph.addNode(rect, null);
  return { graph, id };
}

const solidBlack = {
  type: 'solid',
  color: { r: 0, g: 0, b: 0, a: 1 },
} as const;

function strokeComponent(weight: unknown, position = 'center'): unknown {
  return {
    strokes: [
      { paint: solidBlack, weight, opacity: 1, position, visible: true },
    ],
  };
}

function gradientFills(stops: readonly unknown[]): unknown {
  return {
    fills: [
      {
        paint: { type: 'linear-gradient', stops, angle: 0 },
        opacity: 1,
        visible: true,
        referenceId: 'gradient-fill',
      },
    ],
  };
}

describe('native scene snapshot — current paint model', () => {
  it.each(['line', 'arrow'] as const)(
    'round %s endpoints survive the document snapshot',
    (type) => {
      const graph = createStandaloneSceneGraph();
      const line = createNode(type, {
        endpoints: { start: 'round', end: 'none' },
      });
      graph.addNode(line);
      const snapshot = encodeNativeSceneSnapshot(graph, [line.id]);
      expect(
        parseNativeSceneSnapshot(snapshot).nodes[0]!.components.endpoints,
      ).toEqual({
        start: 'round',
        end: 'none',
      });
    },
  );

  it('carries a uniform stroke weight', () => {
    const { graph, id } = rectWith({
      strokes: strokeComponent({ kind: 'uniform', value: 2 }),
    });
    const snapshot = encodeNativeSceneSnapshot(graph, [id]);
    const node = snapshot.nodes.find((candidate) => candidate.id === id);
    expect(node?.components.strokes?.strokes[0]!.weight).toEqual({
      kind: 'uniform',
      value: 2,
    });
  });

  it('carries a per-side stroke weight', () => {
    const weight = {
      kind: 'per-side',
      values: { top: 1, right: 2, bottom: 3, left: 4 },
    } as const;
    const { graph, id } = rectWith({
      strokes: strokeComponent(weight, 'inside'),
    });
    const snapshot = encodeNativeSceneSnapshot(graph, [id]);
    expect(
      snapshot.nodes.find((candidate) => candidate.id === id)?.components
        .strokes?.strokes[0]!.weight,
    ).toEqual(weight);
  });

  it('rejects an unknown stroke-weight kind', () => {
    const { graph, id } = rectWith({
      strokes: strokeComponent({ kind: 'uniform', value: 1 }),
    });
    const tampered = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, [id])),
    );
    tampered.nodes.find(
      (node: { id: string }) => node.id === id,
    ).components.strokes.strokes[0].weight = { kind: 'diagonal', value: 1 };
    expect(() => parseNativeSceneSnapshot(tampered)).toThrow(/kind is invalid/);
  });

  it('rejects a per-side stroke weight that is missing an edge', () => {
    const { graph, id } = rectWith({
      strokes: strokeComponent({
        kind: 'per-side',
        values: { top: 1, right: 2, bottom: 3, left: 4 },
      }),
    });
    const tampered = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, [id])),
    );
    delete tampered.nodes.find((node: { id: string }) => node.id === id)
      .components.strokes.strokes[0].weight.values.left;
    expect(() => parseNativeSceneSnapshot(tampered)).toThrow(
      /values\.left is required/,
    );
  });

  it('carries an image fill together with its raster options', () => {
    const paint = {
      type: 'image',
      imageHash: 'a'.repeat(40),
      scaleMode: 'tile',
      tileScale: 2,
      cropTransform: [1, 0, 0, 0, 1, 0],
      adjustments: {
        exposure: 0.1,
        contrast: -0.2,
        saturation: 0.3,
        temperature: -0.4,
        tint: 0.5,
        highlights: -0.6,
        shadows: 0.7,
      },
    } as const;
    const { graph, id } = rectWith({
      fills: { fills: [{ paint, opacity: 1, visible: true }] },
    });

    const snapshot = encodeNativeSceneSnapshot(graph, [id]);
    expect(
      snapshot.nodes.find((candidate) => candidate.id === id)?.components.fills
        ?.fills[0]!.paint,
    ).toEqual(paint);
    expect(() =>
      parseNativeSceneSnapshot(JSON.parse(JSON.stringify(snapshot))),
    ).not.toThrow();
  });

  it('rejects an image fill whose tone adjustment leaves the unit range', () => {
    const { graph, id } = rectWith({
      fills: {
        fills: [
          {
            paint: {
              type: 'image',
              imageHash: 'b'.repeat(40),
              scaleMode: 'fill',
              adjustments: {
                exposure: 0,
                contrast: 0,
                saturation: 0,
                temperature: 0,
                tint: 0,
                highlights: 0,
                shadows: 0,
              },
            },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    const tampered = JSON.parse(
      JSON.stringify(encodeNativeSceneSnapshot(graph, [id])),
    );
    tampered.nodes.find(
      (node: { id: string }) => node.id === id,
    ).components.fills.fills[0].paint.adjustments.contrast = 1.5;
    expect(() => parseNativeSceneSnapshot(tampered)).toThrow(
      /adjustments\.contrast must be in the range \[-1, 1\]/,
    );
  });

  it('admits every blend mode the paint model declares', () => {
    for (const blendMode of BLEND_MODES) {
      const { graph, id } = rectWith({
        appearance: { opacity: 1, visible: true, locked: false, blendMode },
      });
      expect(() =>
        parseNativeSceneSnapshot(
          JSON.parse(JSON.stringify(encodeNativeSceneSnapshot(graph, [id]))),
        ),
      ).not.toThrow();
    }
  });

  it('carries gradient stop ids through the snapshot', () => {
    const stops = [
      createColorStop({ position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }),
      createColorStop({ position: 1, color: { r: 0, g: 0, b: 1, a: 1 } }),
    ];
    const { graph, id } = rectWith({ fills: gradientFills(stops) });
    const snapshot = encodeNativeSceneSnapshot(graph, [id]);
    const paint = snapshot.nodes.find((candidate) => candidate.id === id)
      ?.components.fills?.fills[0]!.paint;
    expect(paint).toMatchObject({
      stops: [{ id: stops[0]!.id }, { id: stops[1]!.id }],
    });
  });

  it('hashes two gradients that differ only in stop ids identically', () => {
    // Fixed node id + fixed stop positions/colors, so the ONLY difference
    // between the two snapshots is the stop identity.
    const build = (stopIds: readonly [string, string]) => {
      const stops = [
        createColorStop({
          id: stopIds[0],
          position: 0,
          color: { r: 1, g: 0, b: 0, a: 1 },
        }),
        createColorStop({
          id: stopIds[1],
          position: 1,
          color: { r: 0, g: 0, b: 1, a: 1 },
        }),
      ];
      const { graph, id } = rectWith({ fills: gradientFills(stops) });
      return encodeNativeSceneSnapshot(graph, [id]);
    };

    const a = build(['stop-a0', 'stop-a1']);
    const b = build(['stop-b0', 'stop-b1']);
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));

    expect(hashNativeSceneSnapshot(a)).toBe(hashNativeSceneSnapshot(b));
  });

  it('leaves every identifier other than a stop id in the hash', () => {
    const stops = [
      createColorStop({
        id: 'stop-0',
        position: 0,
        color: { r: 1, g: 0, b: 0, a: 1 },
      }),
      createColorStop({
        id: 'stop-1',
        position: 1,
        color: { r: 0, g: 0, b: 1, a: 1 },
      }),
    ];
    // The gradient-bearing node is a CHILD of a fixed-id root, so the varied
    // node id occurs ONLY inside `nodes[]`. Putting it at the root would repeat
    // it in `rootIds`, which the projection never walks — the assertion would
    // then hold even for a stripper widened to delete every `id` recursively,
    // and would prove nothing about the projection's narrowness.
    const build = (childId: string, referenceId: string) => {
      const graph = createStandaloneSceneGraph();
      const root = createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20 },
      } as never);
      root.id = 'root';
      graph.addNode(root, null);
      const child = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10 },
        fills: {
          fills: [
            {
              referenceId,
              paint: { type: 'linear-gradient', stops, angle: 0 },
              opacity: 1,
              visible: true,
            },
          ],
        },
      } as never);
      child.id = childId;
      graph.addNode(child, root.id);
      return encodeNativeSceneSnapshot(graph, [root.id]);
    };

    const base = build('rect-a', 'fill-a');
    expect(base.rootIds).toEqual(['root']);
    expect(hashNativeSceneSnapshot(build('rect-b', 'fill-a'))).not.toBe(
      hashNativeSceneSnapshot(base),
    );
    expect(hashNativeSceneSnapshot(build('rect-a', 'fill-b'))).not.toBe(
      hashNativeSceneSnapshot(base),
    );
  });

  it('leaves a component property definition id in the hash', () => {
    const build = (definitionId: string) => {
      const graph = createStandaloneSceneGraph();
      const set = createNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        componentPropertyDefs: {
          definitions: [
            {
              id: definitionId,
              name: 'Visible',
              type: 'boolean',
              defaultValue: true,
            },
          ],
        },
      });
      set.id = 'set';
      graph.addNode(set);
      const variant = createNode('frame', {
        componentVariant: { coordinates: {} },
      });
      variant.id = 'variant';
      graph.addNode(variant, set.id);
      return encodeNativeSceneSnapshot(graph, [set.id]);
    };

    expect(hashNativeSceneSnapshot(build('def-b'))).not.toBe(
      hashNativeSceneSnapshot(build('def-a')),
    );
  });

  it('still hashes a changed stop position differently', () => {
    const stops = [
      createColorStop({
        id: 'stop-0',
        position: 0,
        color: { r: 1, g: 0, b: 0, a: 1 },
      }),
      createColorStop({
        id: 'stop-1',
        position: 1,
        color: { r: 0, g: 0, b: 1, a: 1 },
      }),
    ];
    const { graph, id } = rectWith({ fills: gradientFills(stops) });
    const snapshot = encodeNativeSceneSnapshot(graph, [id]);
    const moved = JSON.parse(JSON.stringify(snapshot));
    moved.nodes[0].components.fills.fills[0].paint.stops[1].position = 0.5;

    expect(hashNativeSceneSnapshot(moved)).not.toBe(
      hashNativeSceneSnapshot(snapshot),
    );
  });
});

describe('native scene snapshot — programs', () => {
  const programFill = {
    paint: {
      type: 'program',
      programId: 'prog-1',
      inputs: { speed: 2, on: true, tint: [1, 0, 0, 1] },
    },
    opacity: 1,
    visible: true,
    referenceId: 'program-fill',
  };

  it('validates a program fill', () => {
    const { graph, id } = rectWith({ fills: { fills: [programFill] } });
    const snapshot = encodeNativeSceneSnapshot(graph, [id]);
    const parsed = parseNativeSceneSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(parsed.nodes[0]!.components.fills?.fills[0]!.paint).toEqual(
      programFill.paint,
    );
  });

  it('rejects a program fill with extra keys', () => {
    const { graph, id } = rectWith({ fills: { fills: [programFill] } });
    const tampered = JSON.parse(JSON.stringify(encodeNativeSceneSnapshot(graph, [id])));
    tampered.nodes[0].components.fills.fills[0].paint.extra = 1;
    expect(() => parseNativeSceneSnapshot(tampered)).toThrow(/unknown|extra/i);
  });

  it('rejects program inputs that are not JSON knob values', () => {
    const { graph, id } = rectWith({ fills: { fills: [programFill] } });
    const tampered = JSON.parse(JSON.stringify(encodeNativeSceneSnapshot(graph, [id])));
    tampered.nodes[0].components.fills.fills[0].paint.inputs = { a: 'x' };
    expect(() => parseNativeSceneSnapshot(tampered)).toThrow(/inputs/);
  });

  it('refuses what the shared usage validator refuses', () => {
    const { graph, id } = rectWith({ fills: { fills: [programFill] } });
    const base = JSON.stringify(encodeNativeSceneSnapshot(graph, [id]));
    const spaced = JSON.parse(base);
    spaced.nodes[0].components.fills.fills[0].paint.inputs = { 'my speed': 1 };
    expect(() => parseNativeSceneSnapshot(spaced)).toThrow(/my speed/);
    const longId = JSON.parse(base);
    longId.nodes[0].components.fills.fills[0].paint.programId = 'x'.repeat(257);
    expect(() => parseNativeSceneSnapshot(longId)).toThrow(/programId/);

    const effect = { type: 'program', programId: 'prog-2', inputs: {}, visible: true };
    const fx = rectWith({ effects: { effects: [effect] } });
    const tampered = JSON.parse(JSON.stringify(encodeNativeSceneSnapshot(fx.graph, [fx.id])));
    tampered.nodes[0].components.effects.effects[0].inputs = { 'my speed': 1 };
    expect(() => parseNativeSceneSnapshot(tampered)).toThrow(/my speed/);
  });

  it('validates a program effect without radius', () => {
    const effect = { type: 'program', programId: 'prog-2', inputs: { amount: 3 }, visible: true, referenceId: 'program-effect' };
    const { graph, id } = rectWith({ effects: { effects: [effect] } });
    const snapshot = encodeNativeSceneSnapshot(graph, [id]);
    const parsed = parseNativeSceneSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(parsed.nodes[0]!.components.effects?.effects[0]).toEqual(effect);
  });

  it('rejects a program effect carrying shadow fields', () => {
    const effect = { type: 'program', programId: 'prog-2', inputs: {}, visible: true };
    const { graph, id } = rectWith({ effects: { effects: [effect] } });
    const tampered = JSON.parse(JSON.stringify(encodeNativeSceneSnapshot(graph, [id])));
    tampered.nodes[0].components.effects.effects[0].radius = 4;
    expect(() => parseNativeSceneSnapshot(tampered)).toThrow(/unknown|radius/i);
  });
});
