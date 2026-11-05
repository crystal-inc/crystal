import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import { createDefaultStroke } from '@repo/paint';
import type { WorkspaceDoc } from '@repo/workspace';
import { sceneTargetKey } from '@repo/engine/scene';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  resolveTestSceneTarget,
  useResolvedNodeTargets,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { useCompositeTokenBinding } from '@/features/editor/ui/values/binding/useCompositeTokenBinding';
import { CompositeTokenSlot } from '@/features/editor/ui/values/binding/CompositeTokenSlot';
import { setNumericPropertySource } from '@/features/editor/core/operations/values/setValueSource';
import { useInstanceCollections } from '@/features/editor/ui/properties/hooks/useInstanceCollections';
import { EffectsInputs } from '@/features/editor/ui/properties/sections/EffectsInputs';
import { renderWithDoc } from '../../../../_test-utils';
import { addTestSet } from '../../../../_tokenTestUtils';

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

function Probe({
  property = 'effect.all',
}: {
  property?: 'effect.all' | 'border.all';
}) {
  const targets = useResolvedNodeTargets(['instance']);
  const { sourceNodesByTarget } = useInstanceCollections(
    targets,
    property === 'border.all' ? 'strokes' : 'effects',
  );
  const sourceNode = targets[0]
    ? sourceNodesByTarget.get(sceneTargetKey(targets[0].target))
    : undefined;
  const binding = useCompositeTokenBinding({
    nodeId: 'instance',
    property,
    effectKey: property === 'effect.all' ? 'shadow' : undefined,
    itemIndex: 0,
    currentValue: null,
    sourceNode,
  });
  return (
    <CompositeTokenSlot
      binding={binding}
      name={property === 'border.all' ? 'Stroke style' : 'Effect 1'}
    />
  );
}

async function seed(doc: WorkspaceDoc) {
  const consumer = attachLiveTestScene(doc);
  const source = doc.getPage(doc.addPage('Components'))!;
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  set.id = 'set';
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
    effects: {
      effects: [
        { type: 'blur', visible: true, radius: 8, referenceId: 'shadow' },
      ],
    },
  });
  variant.id = 'variant';
  const instance = createTestNode('frame', {
    instance: { componentSetId: set.id, variantId: variant.id },
    instanceOverrides: { properties: [] },
  });
  instance.id = 'instance';
  delete instance.components.effects;
  await doc.atomic('Seed inherited effect', () => {
    source.sceneGraph.addNode(set);
    source.sceneGraph.addNode(variant, set.id);
    consumer.sceneGraph.addNode(instance);
    addTestSet(doc.tokenStore, {
      id: 'effects',
      name: 'Effects',
      tokens: {
        'effect.soft': {
          name: 'effect.soft',
          type: 'effect',
          value: { type: 'effect', parts: { type: 'blur', radius: '16' } },
        },
        'effect.strong': {
          name: 'effect.strong',
          type: 'effect',
          value: { type: 'effect', parts: { type: 'blur', radius: '32' } },
        },
        'stroke.bold': {
          name: 'stroke.bold',
          type: 'stroke',
          value: {
            type: 'stroke',
            parts: { color: '#ff0000ff', width: '3', style: 'solid' },
          },
        },
      },
    });
  });
  const result = await setNumericPropertySource({
    doc,
    pageId: source.id,
    sceneTarget: { kind: 'node', nodeId: variant.id },
    target: {
      kind: 'composite',
      property: 'effect.all',
      effectKey: 'shadow',
      itemIndex: 0,
    },
    text: '{effect.soft}',
  });
  expect(result.ok).toBe(true);
}

async function rebindSource(doc: WorkspaceDoc, text: string | null) {
  const result = await setNumericPropertySource({
    doc,
    pageId: doc.getPages()[1]!.id,
    sceneTarget: { kind: 'node', nodeId: 'variant' },
    target: {
      kind: 'composite',
      property: 'effect.all',
      effectKey: 'shadow',
      itemIndex: 0,
    },
    text,
  });
  expect(result).toMatchObject({ ok: true });
}

describe('composite bindings on inherited instance collections', () => {
  it('shows and detaches an effect style inherited from a component on another page', async () => {
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['instance']}
        component={EffectsInputs}
      />,
      { setup: seed },
    );

    expect(
      screen.getByRole('button', { name: 'Token binding: Effect 1' }),
    ).toHaveProperty('value', 'effect.soft');
    await user.click(screen.getByRole('button', { name: 'Detach Effect 1' }));

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Token binding: Effect 1' }),
      ).toHaveProperty('value', 'unbound'),
    );
    const consumer = doc.getPages()[0]!;
    expect(
      resolveTestSceneTarget(doc, { kind: 'node', nodeId: 'instance' }).node
        .components.effects?.effects,
    ).toMatchObject([{ type: 'blur', radius: 16 }]);
    expect(
      Object.values(
        consumer.sceneGraph.getNode('instance')?.components.valueSources
          ?.sources ?? {},
      ),
    ).toEqual([]);
    expect(
      Object.values(
        doc.getPages()[1]!.sceneGraph.getNode('variant')?.components
          .valueSources?.sources ?? {},
      ),
    ).toContainEqual(expect.objectContaining({ source: '{effect.soft}' }));
  });

  it('updates the inherited style readout when its source changes on another page', async () => {
    const { doc } = await renderWithDoc(<Probe />, { setup: seed });
    expect(
      screen.getByRole('button', { name: 'Token binding: Effect 1' }),
    ).toHaveProperty('value', 'effect.soft');

    await act(async () => rebindSource(doc, '{effect.strong}'));

    expect(
      screen.getByRole('button', { name: 'Token binding: Effect 1' }),
    ).toHaveProperty('value', 'effect.strong');
    expect(
      doc.getPages()[0]!.sceneGraph.getNode('instance')?.components.effects,
    ).toBeUndefined();
  });

  it('keeps an explicit empty collection unbound and resumes inheritance when removed', async () => {
    const { doc } = await renderWithDoc(<Probe />, { setup: seed });
    const graph = doc.getPages()[0]!.sceneGraph;
    await act(async () =>
      doc.atomic('Clear instance effects', () => {
        graph.replaceCollectionItems('instance', 'effects', []);
      }),
    );

    expect(
      screen.getByRole('button', { name: 'Token binding: Effect 1' }),
    ).toHaveProperty('value', 'unbound');
    expect(
      screen.queryByRole('button', { name: 'Detach Effect 1' }),
    ).toBeNull();

    await act(async () =>
      doc.atomic('Restore inherited effects', () => {
        graph.removeComponent('instance', 'effects');
      }),
    );
    expect(
      screen.getByRole('button', { name: 'Token binding: Effect 1' }),
    ).toHaveProperty('value', 'effect.soft');
  });

  it('does not inherit a style for a locally owned effect collection', async () => {
    await renderWithDoc(<Probe />, {
      setup: async (doc) => {
        await seed(doc);
        doc
          .getPages()[0]!
          .sceneGraph.replaceCollectionItems('instance', 'effects', [
            { type: 'blur', visible: true, radius: 4, referenceId: 'shadow' },
          ]);
      },
    });

    expect(
      screen.getByRole('button', { name: 'Token binding: Effect 1' }),
    ).toHaveProperty('value', 'unbound');
  });

  it('keeps local source overrides ahead of inherited collection sources', async () => {
    const { doc } = await renderWithDoc(<Probe />, {
      setup: async (doc) => {
        await seed(doc);
        const inherited = doc.getPages()[1]!.sceneGraph.getNode('variant')!
          .components.valueSources!.sources;
        doc
          .getPages()[0]!
          .sceneGraph.updateComponent('instance', 'valueSources', {
            sources: Object.fromEntries(
              Object.entries(inherited).map(([key, entry]) => [
                key,
                { ...entry, source: '{effect.strong}' },
              ]),
            ),
          });
      },
    });

    expect(
      screen.getByRole('button', { name: 'Token binding: Effect 1' }),
    ).toHaveProperty('value', 'effect.strong');
    await act(async () => rebindSource(doc, null));
    expect(
      screen.getByRole('button', { name: 'Token binding: Effect 1' }),
    ).toHaveProperty('value', 'effect.strong');
  });

  it('reads whole Stroke styles from the same inherited collection owner', async () => {
    await renderWithDoc(<Probe property='border.all' />, {
      setup: async (doc) => {
        await seed(doc);
        const source = doc.getPages()[1]!;
        source.sceneGraph.replaceCollectionItems('variant', 'strokes', [
          createDefaultStroke(),
        ]);
        doc.getPages()[0]!.sceneGraph.removeComponent('instance', 'strokes');
        const result = await setNumericPropertySource({
          doc,
          pageId: source.id,
          sceneTarget: { kind: 'node', nodeId: 'variant' },
          target: { kind: 'composite', property: 'border.all' },
          text: '{stroke.bold}',
        });
        expect(result).toMatchObject({ ok: true });
      },
    });

    expect(
      screen.getByRole('button', { name: 'Token binding: Stroke style' }),
    ).toHaveProperty('value', 'stroke.bold');
  });
});
