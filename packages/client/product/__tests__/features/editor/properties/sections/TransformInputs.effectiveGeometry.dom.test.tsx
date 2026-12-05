import { SizeInputs } from '@/features/editor/ui/properties/sections/SizeInputs';
import type { PropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createAuthoredEditProjectionPublisher } from '../../../../../../../renderer/src/core/AuthoredEditProjection';
import type { TransformComponent } from '@repo/engine/nodes';
import type { GestureKind } from '@repo/renderer';
import { StrictMode } from 'react';
import { LocalScene } from '@repo/engine/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useResolvedNodeTargets } from '@test/_sceneTargetTestUtils';
import { describe, expect, it } from 'vitest';
import { act, screen } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';
import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { renderWithDoc } from '@test/_test-utils';

function GeometryInputs({ selection }: { selection: PropertyPanelSelection }) {
  return (
    <>
      <TransformInputs selection={selection} />
      <SizeInputs selection={selection} />
    </>
  );
}

describe('TransformInputs effective geometry', () => {
  it('shows private dimensions and sparse catch-up while preserving canonical data and normal draft precedence', async () => {
    const rendered = await renderWithDoc(
      <PropertyPanelSelectionHarness ids={['a']} component={GeometryInputs} />,
      {
        setup(doc) {
          attachSceneGraph(doc.getPages()[0]!.sceneGraph);
          doc.getPages()[0]!.sceneGraph.addNode({
            ...createNode('rect', {
              transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
            }),
            id: 'a',
          });
        },
      },
    );
    const graph = rendered.doc.getPages()[0]!.sceneGraph;
    const background = rendered.localScene.forOwner('geometry', {
      role: 'derived-background',
    });
    const dimensions = () => [
      (screen.getByLabelText('Width') as HTMLInputElement).value,
      (screen.getByLabelText('Height') as HTMLInputElement).value,
    ];
    expect(dimensions()).toEqual(['100', '40']);
    act(() =>
      background.replaceOverride('a', {
        transform: { width: 153, height: 48 },
      }),
    );
    expect(dimensions()).toEqual(['153', '48']);
    expect(graph.getNode('a')!.components.transform).toMatchObject({
      width: 100,
      height: 40,
    });
    act(() => {
      graph.updateComponent('a', 'transform', { width: 153 });
      background.replaceOverride('a', { transform: { height: 48 } });
    });
    expect(dimensions()).toEqual(['153', '48']);
    const draft = rendered.localScene.forOwner('draft');
    act(() => draft.overrideNode('a', { transform: { width: 210 } }));
    expect(dimensions()).toEqual(['210', '48']);
    act(() => draft.clear());
    expect(dimensions()).toEqual(['153', '48']);
    act(() => background.clear());
    expect(dimensions()).toEqual(['153', '40']);
    rendered.unmount();
    await rendered.doc.destroy();
  });
});

function GeometryProbe({
  ids,
  onRender,
}: {
  ids: readonly string[];
  onRender: () => void;
}) {
  const targets = useResolvedNodeTargets(ids);
  onRender();
  return (
    <output aria-label='Effective widths'>
      {targets.map(({ node }) => node.components.transform.width).join(',')}
    </output>
  );
}

it('keeps selected subscriptions granular through StrictMode replay, ID changes, rebind and unmount', async () => {
  let renders = 0;
  const onRender = () => {
    renders += 1;
  };
  const probe = (ids: readonly string[]) => (
    <StrictMode>
      <GeometryProbe ids={ids} onRender={onRender} />
    </StrictMode>
  );
  // Document/canvas lifecycle is outside the replayed subtree.
  const rendered = await renderWithDoc(probe(['a']), {
    setup(doc) {
      const graph = doc.getPages()[0]!.sceneGraph;
      attachSceneGraph(graph);
      for (const id of ['a', 'b'])
        graph.addNode({
          ...createNode('rect', {
            transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
          }),
          id,
        });
    },
  });
  const original = rendered.localScene;
  const background = original.forOwner('geometry', {
    role: 'derived-background',
  });
  act(() => background.overrideNode('a', { transform: { width: 153 } }));
  expect(screen.getByLabelText('Effective widths').textContent).toBe('153');
  const beforeUnrelated = renders;
  act(() => background.overrideNode('b', { transform: { width: 200 } }));
  expect(renders).toBe(beforeUnrelated);
  rendered.rerender(probe(['b']));
  expect(screen.getByLabelText('Effective widths').textContent).toBe('200');
  const beforeOldId = renders;
  act(() => background.overrideNode('a', { transform: { width: 175 } }));
  expect(renders).toBe(beforeOldId);
  const replacement = new LocalScene(rendered.doc.getPages()[0]!.sceneGraph);
  act(() => setCurrentLocalScene(replacement, rendered.presence));
  expect(screen.getByLabelText('Effective widths').textContent).toBe('100');
  const beforeOldScene = renders;
  act(() => background.overrideNode('b', { transform: { width: 250 } }));
  expect(renders).toBe(beforeOldScene);
  act(() =>
    replacement
      .forOwner('geometry', { role: 'derived-background' })
      .overrideNode('b', { transform: { width: 300 } }),
  );
  expect(screen.getByLabelText('Effective widths').textContent).toBe('300');
  const secondPage = rendered.doc.getPage(rendered.doc.addPage('Other page'))!;
  secondPage.sceneGraph.addNode({
    ...createNode('rect', {
      transform: { x: 0, y: 0, width: 70, height: 40, rotation: 0 },
    }),
    id: 'b',
  });
  const secondScene = new LocalScene(secondPage.sceneGraph);
  act(() => {
    attachSceneGraph(secondPage.sceneGraph);
    setCurrentLocalScene(secondScene, rendered.presence);
  });
  expect(screen.getByLabelText('Effective widths').textContent).toBe('70');
  const beforeOldGraphScene = renders;
  act(() =>
    replacement
      .forOwner('geometry')
      .overrideNode('b', { transform: { width: 400 } }),
  );
  expect(renders).toBe(beforeOldGraphScene);
  act(() =>
    secondScene
      .forOwner('geometry', { role: 'derived-background' })
      .overrideNode('b', { transform: { width: 80 } }),
  );
  expect(screen.getByLabelText('Effective widths').textContent).toBe('80');
  rendered.unmount();
  const afterUnmount = renders;
  act(() =>
    secondScene
      .forOwner('geometry')
      .overrideNode('b', { transform: { width: 90 } }),
  );
  setCurrentLocalScene(null, rendered.presence);
  expect(renders).toBe(afterUnmount);
  await rendered.doc.destroy();
});

it('retains the right private residuals for each independent sparse projection', async () => {
  const cases: {
    kind: GestureKind;
    patch: Partial<TransformComponent>;
    expected: string[];
  }[] = [
    {
      kind: 'local-transform',
      patch: { x: 25 },
      expected: ['25', '20', '153', '48'],
    },
    {
      kind: 'local-transform',
      patch: { width: 210 },
      expected: ['10', '20', '210', '48'],
    },
    { kind: 'resize', patch: { x: 125 }, expected: ['25', '20', '153', '48'] },
    // With a 90-degree parent, changing world X changes parent-local Y.
    { kind: 'drag', patch: { x: 380 }, expected: ['10', '0', '153', '48'] },
  ];
  const rendered = await renderWithDoc(
    <PropertyPanelSelectionHarness ids={['a']} component={GeometryInputs} />,
    {
      setup(doc) {
        const graph = doc.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({
          ...createNode('frame', {
            transform: {
              x: 100,
              y: 50,
              width: 400,
              height: 300,
              rotation: 90,
            },
          }),
          id: 'parent',
        });
        graph.addNode(
          {
            ...createNode('rect', {
              transform: {
                x: 10,
                y: 20,
                width: 100,
                height: 40,
                rotation: 0,
              },
            }),
            id: 'a',
          },
          'parent',
        );
      },
    },
  );

  const graph = rendered.doc.getPages()[0]!.sceneGraph;
  const readInputs = () =>
    ['X', 'Y', 'Width', 'Height'].map(
      (label) => (screen.getByLabelText(label) as HTMLInputElement).value,
    );
  try {
    act(() =>
      rendered.localScene
        .forOwner('geometry', { role: 'derived-background' })
        .overrideNode('a', { transform: { width: 153, height: 48 } }),
    );
    for (const [index, { kind, patch, expected }] of cases.entries()) {
      // Give each producer and gesture a distinct lifetime, then prove clear
      // before measuring another sparse receipt against the common graph.
      const id = `sparse-${index}`;
      const publisher = createAuthoredEditProjectionPublisher(
        rendered.presence,
        id,
      );
      expect(readInputs(), id).toEqual(['10', '20', '153', '48']);
      try {
        act(() =>
          publisher.publish({
            gestureId: id,
            kind,
            nodeIds: ['a'],
            // The public presence type requires complete components; exercise the
            // decoder's runtime tolerance of sparse transform fields explicitly.
            // @ts-expect-error Deliberately sparse runtime projection regression.
            overrides: new Map([['a', { transform: patch }]]),
          }),
        );
        expect(readInputs(), id).toEqual(expected);
        expect(graph.getNode('a')!.components.transform).toMatchObject({
          x: 10,
          y: 20,
          width: 100,
          height: 40,
          rotation: 0,
        });
      } finally {
        act(() => publisher.clear());
      }
      expect(readInputs(), id).toEqual(['10', '20', '153', '48']);
    }
  } finally {
    rendered.unmount();
    await rendered.doc.destroy();
  }
});

it('shows private readonly-sized geometry in the current primary inspector without changing the canonical size', async () => {
  const rendered = await renderWithDoc(<PrimaryPropertiesPanel />, {
    setup(doc) {
      const graph = doc.getPages()[0]!.sceneGraph;
      attachSceneGraph(graph);
      graph.addNode({
        ...createNode('rect', { transform: { width: 100, height: 40 } }),
        id: 'primary-private-size',
      });
      useSelectionStore
        .getState()
        .setSelection([nodeSceneTarget('primary-private-size')]);
    },
  });
  const graph = rendered.doc.getPages()[0]!.sceneGraph;
  const derived = rendered.localScene.forOwner('derived-size', {
    role: 'derived-background',
  });
  act(() =>
    derived.replaceOverride('primary-private-size', {
      transform: { width: 153, height: 48 },
    }),
  );
  expect((screen.getByLabelText('Width') as HTMLInputElement).value).toBe(
    '153',
  );
  expect((screen.getByLabelText('Height') as HTMLInputElement).value).toBe(
    '48',
  );
  expect(
    graph.getNode('primary-private-size')!.components.transform,
  ).toMatchObject({ width: 100, height: 40 });
  rendered.unmount();
  await rendered.doc.destroy();
});
