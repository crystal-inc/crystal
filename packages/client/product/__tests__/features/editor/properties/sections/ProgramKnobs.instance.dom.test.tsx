import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import {
  listInstanceOverrideGroups,
  nodeSceneTarget,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { Effect, Fill, ProgramDefinition } from '@repo/paint';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { resetInstanceOverrideGroup } from '@/features/editor/core/operations/component-nodes/resetInstance';
import { FillInputs } from '@/features/editor/ui/properties/sections/FillInputs';
import { EffectsInputs } from '@/features/editor/ui/properties/sections/EffectsInputs';
import { renderWithDoc } from '../../../../_test-utils';

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

const knobs: ProgramDefinition['inputs'] = [
  {
    name: 'amount',
    label: 'Amount',
    type: 'number',
    min: 0,
    max: 100,
    step: 1,
    default: 10,
  },
  { name: 'on', label: 'Enabled', type: 'toggle', default: false },
];
const source = 'half4 main(float2 p) { return half4(1); }';
const NOISE: ProgramDefinition = {
  id: 'noise',
  name: 'Noise',
  role: 'fill',
  source,
  inputs: knobs,
};
const GLOW: ProgramDefinition = {
  id: 'glow',
  name: 'Glow',
  role: 'effect',
  source,
  inputs: knobs,
};

const fill: Fill = {
  paint: { type: 'program', programId: 'noise', inputs: { amount: 30 } },
  opacity: 1,
  visible: true,
};
const effect: Effect = {
  type: 'program',
  programId: 'glow',
  inputs: { amount: 30 },
  visible: true,
};

type Inputs = Record<string, number | boolean>;

/** A component whose main variant carries a program fill and effect, and one instance of it. */
async function renderInstance(
  section: 'fill' | 'effect',
  component: 'fills' | 'effects',
) {
  const rendered = await renderWithDoc(<div />);
  const { doc } = rendered;
  doc.programs.upsert(NOISE);
  doc.programs.upsert(GLOW);
  const graph = attachLiveTestScene(doc).sceneGraph;
  const source = {
    ...createTestNode('frame', {
      fills: { fills: [fill] },
      effects: { effects: [effect] },
    }),
    id: 'source-frame',
  };
  graph.addNode(source);
  const created = await createComponent({ nodeIds: [source.id] });
  expect(created.ok).toBe(true);
  const instance = await createInstance({
    componentSetId: created.data!.setId,
    position: { x: 300, y: 100 },
  });
  expect(instance.ok).toBe(true);
  const instanceId = instance.data!.instanceId;
  const mainId = graph.getNode(instanceId)!.components.instance!.variantId;

  rendered.rerender(
    <PropertyPanelSelectionHarness
      ids={[instanceId]}
      component={section === 'fill' ? FillInputs : EffectsInputs}
    />,
  );
  // The instance stores no collection of its own: an edit lands as a
  // whole-collection override, so read through the override when there is one.
  const stored = (id: string): Inputs | null => {
    const node = graph.getNode(id)!;
    const override = node.components.instanceOverrides?.properties.find(
      (entry) =>
        entry.layerPath.length === 0 &&
        entry.property.kind === 'component-field' &&
        entry.property.component === component,
    );
    const items =
      override?.value.kind === 'value'
        ? (override.value.value as ReadonlyArray<Fill | Effect>)
        : section === 'fill'
          ? node.components.fills?.fills
          : node.components.effects?.effects;
    const first = items?.[0];
    const item = first && 'paint' in first ? first.paint : first;
    return item && item.type === 'program' ? (item.inputs as Inputs) : null;
  };
  return { ...rendered, graph, instanceId, mainId, stored };
}

const overrideGroups = (
  graph: SceneGraphLike,
  id: string,
  component: 'fills' | 'effects',
) =>
  listInstanceOverrideGroups(
    graph.getNode(id)!.components.instanceOverrides?.properties ?? [],
    [],
  ).filter(
    (group) => group.kind === 'collection' && group.collection === component,
  );

describe.each([
  ['fill', 'fills'],
  ['effect', 'effects'],
] as const)('program %s knobs on an instance', (section, component) => {
  it('editing a knob overrides, the main component does not leak into it, and reset restores inheritance', async () => {
    const { user, graph, instanceId, mainId, stored } = await renderInstance(
      section,
      component,
    );
    expect(overrideGroups(graph, instanceId, component)).toEqual([]);

    await user.click(screen.getByRole('button', { name: /knobs$/ }));
    const amount = screen.getByLabelText('Amount');
    await user.click(amount);
    await user.clear(amount);
    await user.type(amount, '55{Enter}');

    // The edit is an override on the instance; the main component is untouched.
    await waitFor(() => expect(stored(instanceId)).toEqual({ amount: 55 }));
    expect(overrideGroups(graph, instanceId, component)).toHaveLength(1);
    expect(stored(mainId)).toEqual({ amount: 30 });

    // A later edit of the main component's knob does not reach the override.
    act(() => {
      graph.replaceCollectionItems(
        mainId,
        component,
        [section === 'fill' ? fill : effect].map((item) => {
          const base = item as Fill & Effect;
          return section === 'fill'
            ? {
                ...base,
                paint: {
                  type: 'program' as const,
                  programId: 'noise',
                  inputs: { amount: 80 },
                },
              }
            : { ...base, inputs: { amount: 80 } };
        }) as never,
      );
    });
    expect(stored(mainId)).toEqual({ amount: 80 });
    expect(stored(instanceId)).toEqual({ amount: 55 });

    // Reset restores inheritance: the panel reads the main component's value again.
    for (const group of overrideGroups(graph, instanceId, component)) {
      const result = await resetInstanceOverrideGroup({
        targets: [nodeSceneTarget(instanceId)],
        group,
        label: 'Reset',
      });
      expect(result.ok).toBe(true);
    }
    await waitFor(() =>
      expect(overrideGroups(graph, instanceId, component)).toEqual([]),
    );
    await waitFor(() =>
      expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe(
        '80',
      ),
    );
  });
});
