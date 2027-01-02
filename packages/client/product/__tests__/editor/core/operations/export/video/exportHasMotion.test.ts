import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { componentLayerId, nodeSceneTarget } from '@repo/engine/scene';
import type { Effect, Fill, ProgramDefinition } from '@repo/paint';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { exportHasMotion } from '@/features/editor/core/operations/export/video/exportHasMotion';

const documents: WorkspaceDoc[] = [];
afterEach(async () => {
  await Promise.all(documents.splice(0).map((doc) => doc.destroy()));
});

const program = (
  id: string,
  source: string,
  role: ProgramDefinition['role'] = 'fill',
): ProgramDefinition => ({ id, name: id, role, source, inputs: [] });

const TIMED = program(
  'timed',
  'half4 main(float2 p) { return half4(sin(time), 0, 0, 1); }',
);
const STILL = program('still', 'half4 main(float2 p) { return half4(1); }');
const POINTER = program(
  'pointer',
  'half4 main(float2 p) { return half4(pointerInside, 0, 0, 1); }',
);
const TIMED_EFFECT = program(
  'timed-effect',
  'half4 main(float2 p) { return content.eval(p) * half4(fract(time)); }',
  'effect',
);

const programFill = (programId: string, visible = true): Fill => ({
  paint: { type: 'program', programId, inputs: {} },
  opacity: 1,
  visible,
});

async function fixture() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `export-motion-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  for (const def of [TIMED, STILL, POINTER, TIMED_EFFECT])
    doc.programs.upsert(def);
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const moves = (...ids: string[]) =>
    exportHasMotion({
      pageId: page.id,
      graph,
      components: doc.componentIndex,
      programs: doc.programs,
      targets: ids.map(nodeSceneTarget),
    });
  return { doc, graph, moves };
}

/** A component whose child layer holds `fill`, and one instance of it. */
async function componentFixture(fill: Fill, layerVisible = true) {
  const f = await fixture();
  await f.doc.atomic('Seed component', () => {
    f.graph.addNode({
      ...createTestNode('frame', {
        fills: { fills: [] },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    });
    f.graph.addNode(
      {
        ...createTestNode('frame', {
          fills: { fills: [] },
          componentVariant: { coordinates: {} },
        }),
        id: 'variant',
      },
      'set',
    );
    f.graph.addNode(
      {
        ...createTestNode('frame', {
          componentLayer: { id: componentLayerId('wrap') },
          fills: { fills: [] },
          appearance: {
            ...createTestNode('frame').components.appearance,
            visible: layerVisible,
          },
        }),
        id: 'wrap',
      },
      'variant',
    );
    f.graph.addNode(
      {
        ...createTestNode('rect', {
          componentLayer: { id: componentLayerId('shader') },
          fills: { fills: [fill] },
        }),
        id: 'shader',
      },
      'wrap',
    );
    f.graph.addNode({
      ...createTestNode('frame', { fills: { fills: [] } }),
      id: 'page-frame',
    });
    f.graph.addNode(
      {
        ...createTestNode('frame', {
          fills: { fills: [] },
          instance: { componentSetId: 'set', variantId: 'variant' },
          instanceOverrides: { properties: [] },
        }),
        id: 'instance',
      },
      'page-frame',
    );
  });
  return f;
}

describe('exportHasMotion', () => {
  it('a static frame does not move', async () => {
    const { graph, moves } = await fixture();
    graph.addNode({ ...createTestNode('frame'), id: 'frame' });
    graph.addNode(
      {
        ...createTestNode('rect', { fills: { fills: [programFill('still')] } }),
        id: 'rect',
      },
      'frame',
    );
    expect(moves('frame')).toBe(false);
  });

  it('a program that reads time moves, as a fill deep in the subtree or as an effect', async () => {
    const { graph, moves } = await fixture();
    graph.addNode({ ...createTestNode('frame'), id: 'frame' });
    graph.addNode({ ...createTestNode('frame'), id: 'inner' }, 'frame');
    graph.addNode(
      {
        ...createTestNode('rect', { fills: { fills: [programFill('timed')] } }),
        id: 'rect',
      },
      'inner',
    );
    const effect: Effect = {
      type: 'program',
      programId: 'timed-effect',
      inputs: {},
      visible: true,
    };
    graph.addNode({
      ...createTestNode('rect', { effects: { effects: [effect] } }),
      id: 'glow',
    });
    expect(moves('frame')).toBe(true);
    expect(moves('glow')).toBe(true);
  });

  it('a pointer-only program is still in an export (no pointer)', async () => {
    const { graph, moves } = await fixture();
    graph.addNode({
      ...createTestNode('rect', { fills: { fills: [programFill('pointer')] } }),
      id: 'rect',
    });
    expect(moves('rect')).toBe(false);
  });

  it('a program slowed to zero is still, and moves once a use of it is not', async () => {
    const { doc, graph, moves } = await fixture();
    doc.programs.upsert({
      ...program(
        'speed',
        'uniform float speed; half4 main(float2 p) { return half4(sin(time * speed)); }',
      ),
      inputs: [
        {
          name: 'speed',
          label: 'Speed',
          type: 'number',
          default: 0,
          min: 0,
          max: 2,
        },
      ],
    });
    const use = (speed: number): Fill => ({
      ...programFill('speed'),
      paint: { type: 'program', programId: 'speed', inputs: { speed } },
    });
    const rect = (id: string, ...fills: Fill[]) =>
      graph.addNode({ ...createTestNode('rect', { fills: { fills } }), id });
    rect('default', programFill('speed'));
    rect('both', use(0), use(1));
    expect(moves('default')).toBe(false);
    expect(moves('both')).toBe(true);
  });

  it('a hidden program layer, a hidden ancestor or a hidden fill does not move', async () => {
    const { graph, moves } = await fixture();
    const hidden = {
      ...createTestNode('frame').components.appearance,
      visible: false,
    };
    graph.addNode({ ...createTestNode('frame'), id: 'frame' });
    graph.addNode(
      {
        ...createTestNode('rect', {
          fills: { fills: [programFill('timed')] },
          appearance: hidden,
        }),
        id: 'hidden-layer',
      },
      'frame',
    );
    graph.addNode(
      {
        ...createTestNode('frame', { appearance: hidden }),
        id: 'hidden-group',
      },
      'frame',
    );
    graph.addNode(
      {
        ...createTestNode('rect', { fills: { fills: [programFill('timed')] } }),
        id: 'under-hidden',
      },
      'hidden-group',
    );
    graph.addNode(
      {
        ...createTestNode('rect', {
          fills: { fills: [programFill('timed', false)] },
        }),
        id: 'hidden-fill',
      },
      'frame',
    );
    expect(moves('frame')).toBe(false);
  });

  it('an instance of a component whose layer holds a timed program moves, also inside a container', async () => {
    const { moves } = await componentFixture(programFill('timed'));
    expect(moves('instance')).toBe(true);
    expect(moves('page-frame')).toBe(true);
  });

  it('an instance whose program layer is hidden in the component does not move', async () => {
    const { moves } = await componentFixture(programFill('timed'), false);
    expect(moves('instance')).toBe(false);
  });

  it('a missing definition does not move', async () => {
    const { graph, moves } = await fixture();
    graph.addNode({
      ...createTestNode('rect', { fills: { fills: [programFill('gone')] } }),
      id: 'rect',
    });
    expect(moves('rect')).toBe(false);
  });
});
