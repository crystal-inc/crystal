import type { BuiltinEffect } from '@repo/paint';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import {
  componentLayerId,
  resolveSceneTarget,
  resolveInstanceCollectionItemsFromSource,
  type SceneTarget,
} from '@repo/engine/scene';
import { useResolvedSceneTargets } from '@/features/editor/core/hooks';
import { createPropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { createTestNode } from '@repo/engine/testing';
import { bindingTargetKey } from '@repo/engine/tokens';
import { propagateValueSources, type WorkspaceDoc } from '@repo/workspace';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { EffectsInputs } from '@/features/editor/ui/properties/sections/EffectsInputs';
import { renderWithDoc } from '../../../../_test-utils';
import { addTestSet, setTestToken } from '../../../../_tokenTestUtils';

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

function seed(doc: WorkspaceDoc, bound = true) {
  const graph = attachLiveTestScene(doc).sceneGraph;
  addTestSet(doc.tokenStore, {
    id: 'colors',
    name: 'Colors',
    tokens: {
      red: {
        name: 'red',
        type: 'color',
        value: { type: 'color', source: '#ff000040' },
      },
      blue: {
        name: 'blue',
        type: 'color',
        value: { type: 'color', source: '#0000ff80' },
      },
      soft: {
        name: 'soft',
        type: 'opacity',
        value: { type: 'opacity', source: '0.2' },
      },
    },
  });
  for (const [id, color, source] of [
    ['a', { r: 1, g: 0, b: 0, a: 64 / 255 }, '{red}'],
    ['b', { r: 0, g: 0, b: 1, a: 128 / 255 }, '{blue}'],
  ] as const) {
    graph.addNode({
      ...createTestNode('rect', {
        effects: {
          effects: [
            {
              ...(bound ? { referenceId: id } : {}),
              type: 'dropShadow',
              visible: true,
              color,
              offset: { x: 0, y: 4 },
              radius: 8,
              spread: 0,
            },
          ],
        },
        valueSources: {
          sources: bound
            ? {
                [bindingTargetKey({
                  kind: 'effect',
                  effectKey: id,
                  field: 'color',
                  itemIndex: 0,
                })]: { source },
              }
            : {},
        },
      }),
      id,
    });
  }
  doc.undo.stopCapturing();
}

const effect = (doc: WorkspaceDoc, id: string) =>
  doc.getPages()[0]!.sceneGraph.getNode(id)!.components.effects!
    .effects[0]! as BuiltinEffect;
const source = (doc: WorkspaceDoc, id: string) =>
  Object.values(
    doc.getPages()[0]!.sceneGraph.getNode(id)!.components.valueSources
      ?.sources ?? {},
  )[0];

function TargetEffects({ target }: { target: SceneTarget }) {
  const { targets } = useResolvedSceneTargets([target]);
  return <EffectsInputs selection={createPropertyPanelSelection(targets)} />;
}

describe('shadow opacity in Properties', () => {
  it('rejects invalid and restricted opacity sources without changing the color binding', async () => {
    const { doc, user, rerender } = await renderWithDoc(<div />, {
      setup: (doc) => {
        seed(doc);
        addTestSet(doc.tokenStore, {
          id: 'restricted',
          name: 'Restricted',
          tokens: {
            size: {
              name: 'size',
              type: 'sizing',
              value: { type: 'sizing', source: '0.5' },
            },
            restricted: {
              name: 'restricted',
              type: 'opacity',
              value: { type: 'opacity', source: '0.5' },
            },
          },
        });
      },
    });
    for (const [text, status] of [
      ['{size}', 'enabled'],
      ['0.5px', 'enabled'],
      ['{restricted}', 'reference-only'],
      ['{restricted}', 'disabled'],
    ] as const) {
      rerender(<div />);
      act(() => doc.tokenStore.setTokenSetStatus('restricted', status));
      expect(doc.tokenStore.getTokenSetStatus('restricted')).toBe(status);
      rerender(
        <PropertyPanelSelectionHarness
          key={`${status}:${text}`}
          ids={['a']}
          component={EffectsInputs}
        />,
      );
      await user.click(
        screen.getByRole('button', { name: 'Effect 1 details' }),
      );
      const input = screen.getByRole('textbox', { name: 'Effect 1 opacity' });
      expect(input.getAttribute('aria-invalid')).not.toBe('true');
      await user.clear(input);
      await user.type(input, `${text.replaceAll('{', '{{')}{Enter}`);
      expect(input.getAttribute('aria-invalid'), `${status}: ${text}`).toBe(
        'true',
      );
      expect(effect(doc, 'a').color?.a).toBe(64 / 255);
      expect(source(doc, 'a')).toEqual({ source: '{red}' });
    }
  });

  it('refuses the whole selection when a later layer withholds the opacity token', async () => {
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['a', 'b']}
        component={EffectsInputs}
      />,
      {
        setup: (doc) => {
          seed(doc);
          doc.tokenThemeStore.createGroup({ id: 'scope', name: 'Scope' });
          for (const [id, status] of [
            ['enabled', 'enabled'],
            ['reference', 'reference-only'],
          ] as const) {
            doc.tokenThemeStore.createTokenTheme({
              id,
              name: id,
              groupId: 'scope',
              sets: [{ setId: 'colors', status }],
            });
          }
          doc.tokenThemeStore.selectTokenTheme('scope', 'enabled');
          doc.getPages()[0]!.sceneGraph.updateComponent('b', 'themeOverrides', {
            overrides: { scope: 'reference' },
          });
        },
      },
    );
    await user.click(screen.getByRole('button', { name: 'Effect 1 details' }));
    const undoDepth = doc.undo.undoStackLength;
    const input = screen.getByRole('textbox', { name: 'Effect 1 opacity' });
    await user.clear(input);
    await user.type(input, '{{soft}{Enter}');
    expect(effect(doc, 'a').color?.a).toBe(64 / 255);
    expect(effect(doc, 'b').color?.a).toBe(128 / 255);
    expect(source(doc, 'a')).toEqual({ source: '{red}' });
    expect(source(doc, 'b')).toEqual({ source: '{blue}' });
    expect(doc.undo.undoStackLength).toBe(undoDepth);
  });

  it('uses the layer theme for choosing and authoring an opacity reference', async () => {
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness ids={['a']} component={EffectsInputs} />,
      {
        setup: (doc) => {
          seed(doc);
          addTestSet(doc.tokenStore, {
            id: 'dark',
            name: 'Dark',
            tokens: {
              'local.opacity': {
                name: 'local.opacity',
                type: 'opacity',
                value: { type: 'opacity', source: '0.4' },
              },
            },
          });
          doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
          doc.tokenThemeStore.createTokenTheme({
            id: 'light',
            name: 'Light',
            groupId: 'scheme',
            sets: [
              { setId: 'colors', status: 'enabled' },
              { setId: 'dark', status: 'disabled' },
            ],
          });
          doc.tokenThemeStore.createTokenTheme({
            id: 'dark',
            name: 'Dark',
            groupId: 'scheme',
            sets: [
              { setId: 'colors', status: 'enabled' },
              { setId: 'dark', status: 'enabled' },
            ],
          });
          doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
          doc.getPages()[0]!.sceneGraph.updateComponent('a', 'themeOverrides', {
            overrides: { scheme: 'dark' },
          });
        },
      },
    );
    await user.click(screen.getByRole('button', { name: 'Effect 1 details' }));
    await user.click(
      screen.getByRole('button', {
        name: 'Use token reference for Effect 1 opacity',
      }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'local.opacity' }),
    );
    await waitFor(() => expect(effect(doc, 'a').color?.a).toBe(0.4));
    expect(source(doc, 'a')).toMatchObject({
      source: '{red}',
      modifier: { type: 'alpha', value: '{local.opacity}' },
    });
    const input = screen.getByRole('textbox', { name: 'Effect 1 opacity' });
    await user.clear(input);
    await user.type(input, '{{local');
    expect(
      await screen.findByRole('button', { name: /local\.opacity/ }),
    ).toBeTruthy();
    await user.clear(input);
    await user.type(input, '{{local.opacity} * 0.5{Enter}');
    await waitFor(() => expect(effect(doc, 'a').color?.a).toBe(0.2));
    expect(source(doc, 'a')?.source).toBe('{red}');
  });

  it('edits fresh unbound shadows through the same collection path', async () => {
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['a', 'b']}
        component={EffectsInputs}
      />,
      { setup: (doc) => seed(doc, false) },
    );
    await user.click(screen.getByRole('button', { name: 'Effect 1 details' }));
    const opacity = screen.getByRole('textbox', { name: 'Effect 1 opacity' });
    await user.clear(opacity);
    await user.type(opacity, '40%{Enter}');
    await waitFor(() => {
      expect(effect(doc, 'a').color).toEqual({ r: 1, g: 0, b: 0, a: 0.4 });
      expect(effect(doc, 'b').color).toEqual({ r: 0, g: 0, b: 1, a: 0.4 });
    });
    await act(async () => doc.undo.undo());
    expect(effect(doc, 'a').color?.a).toBe(64 / 255);
    expect(effect(doc, 'b').color?.a).toBe(128 / 255);
  });

  it('keeps an opacity token live across selected shadows and clears back to each color alpha', async () => {
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['a', 'b']}
        component={EffectsInputs}
      />,
      { setup: seed },
    );
    await user.click(screen.getByRole('button', { name: 'Effect 1 details' }));
    await user.click(
      screen.getByRole('button', {
        name: 'Use token reference for Effect 1 opacity',
      }),
    );
    await user.click(await screen.findByRole('button', { name: 'soft' }));
    await waitFor(() => {
      expect(effect(doc, 'a').color?.a).toBe(0.2);
      expect(effect(doc, 'b').color?.a).toBe(0.2);
    });
    await act(async () =>
      runWorkspaceAction(doc, 'Update opacity token', (mutation) => {
        setTestToken(doc.tokenStore, 'colors', 'soft', {
          name: 'soft',
          type: 'opacity',
          value: { type: 'opacity', source: '0.6' },
        });
        propagateValueSources(doc, mutation, new Set(['soft']));
      }),
    );
    await waitFor(() => {
      expect(effect(doc, 'a').color?.a).toBe(0.6);
      expect(effect(doc, 'b').color?.a).toBe(0.6);
    });
    await user.clear(screen.getByRole('textbox', { name: 'Effect 1 opacity' }));
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(effect(doc, 'a').color).toEqual({ r: 1, g: 0, b: 0, a: 64 / 255 });
      expect(effect(doc, 'b').color).toEqual({
        r: 0,
        g: 0,
        b: 1,
        a: 128 / 255,
      });
    });
    expect(source(doc, 'a')).toMatchObject({ source: '{red}' });
    expect(source(doc, 'b')).toMatchObject({ source: '{blue}' });
    expect(source(doc, 'a')).not.toHaveProperty('modifier');
    expect(source(doc, 'b')).not.toHaveProperty('modifier');
    await act(async () => doc.undo.undo());
    expect(effect(doc, 'a').color?.a).toBe(0.6);
    expect(effect(doc, 'b').color?.a).toBe(0.6);
  });

  it.each(['root', 'child'] as const)(
    'binds opacity on an instance %s without changing its source or another instance',
    async (kind) => {
      const layer = componentLayerId('shadow-layer');
      const targetFor = (instanceId: string): SceneTarget =>
        kind === 'root'
          ? { kind: 'node', nodeId: instanceId }
          : { kind: 'instance-layer', instanceId, layerPath: [layer] };
      const target = targetFor('instance');
      const { doc, user } = await renderWithDoc(
        <TargetEffects target={target} />,
        {
          setup: async (doc) => {
            seed(doc);
            const graph = doc.getPages()[0]!.sceneGraph;
            await doc.atomic('Create component', () => {
              graph.addNode({
                ...createTestNode('frame', {
                  componentSet: {
                    defaultVariantId: 'variant',
                    variantAxes: [],
                  },
                }),
                id: 'set',
              });
              graph.addNode(
                {
                  ...createTestNode('frame', {
                    componentVariant: { coordinates: {} },
                    ...(kind === 'root'
                      ? {
                          effects: graph.getNode('a')!.components.effects!,
                          valueSources:
                            graph.getNode('a')!.components.valueSources!,
                        }
                      : {}),
                  }),
                  id: 'variant',
                },
                'set',
              );
              graph.updateComponent('a', 'componentLayer', { id: layer });
              graph.moveNode('a', 'variant');
              for (const id of ['instance', 'peer']) {
                const base = createTestNode('frame', {
                  instance: { componentSetId: 'set', variantId: 'variant' },
                });
                const {
                  fills: _fills,
                  strokes: _strokes,
                  effects: _effects,
                  ...components
                } = base.components;
                graph.addNode({ ...base, id, components });
              }
            });
            doc.undo.stopCapturing();
          },
        },
      );
      const before = doc.undo.undoStackLength;
      await user.click(
        screen.getByRole('button', { name: 'Effect 1 details' }),
      );
      await user.click(
        screen.getByRole('button', {
          name: 'Use token reference for Effect 1 opacity',
        }),
      );
      await user.click(await screen.findByRole('button', { name: 'soft' }));
      const resolve = (instanceId: string) =>
        resolveSceneTarget({
          pageId: doc.getPages()[0]!.id,
          graph: doc.getPages()[0]!.sceneGraph,
          components: doc.componentIndex,
          target: targetFor(instanceId),
        })!.node;
      const resolvedEffect = (instanceId: string) =>
        resolveInstanceCollectionItemsFromSource(
          {
            pageId: doc.getPages()[0]!.id,
            graph: doc.getPages()[0]!.sceneGraph,
            components: doc.componentIndex,
          },
          resolve(instanceId),
          'effects',
        )![0]! as BuiltinEffect;
      await waitFor(() =>
        expect(resolvedEffect('instance').color?.a).toBe(0.2),
      );
      expect(resolvedEffect('peer').color?.a).toBe(64 / 255);
      expect(effect(doc, kind === 'root' ? 'variant' : 'a').color?.a).toBe(
        64 / 255,
      );
      expect(
        Object.values(resolve('instance').components.valueSources!.sources),
      ).toContainEqual(
        expect.objectContaining({
          source: '{red}',
          modifier: { type: 'alpha', value: '{soft}', space: 'srgb' },
        }),
      );
      expect(doc.undo.undoStackLength).toBe(before + 1);
      const hex = screen.getByRole('textbox', {
        name: 'Hex color: Effect 1 color',
      });
      await user.clear(hex);
      await user.type(hex, '#00FF00{Enter}');
      await waitFor(() =>
        expect(resolvedEffect('instance').color).toEqual({
          r: 0,
          g: 1,
          b: 0,
          a: 0.2,
        }),
      );
      expect(resolvedEffect('peer').color).toEqual({
        r: 1,
        g: 0,
        b: 0,
        a: 64 / 255,
      });
      expect(
        Object.values(resolve('instance').components.valueSources!.sources),
      ).toContainEqual(
        expect.objectContaining({
          modifier: { type: 'alpha', value: '{soft}', space: 'srgb' },
        }),
      );
      await act(async () => doc.undo.undo());
      expect(resolvedEffect('instance').color).toEqual({
        r: 1,
        g: 0,
        b: 0,
        a: 0.2,
      });
      const opacity = screen.getByRole('textbox', { name: 'Effect 1 opacity' });
      await user.clear(opacity);
      await user.keyboard('{Enter}');
      await waitFor(() =>
        expect(resolvedEffect('instance').color?.a).toBe(64 / 255),
      );
      await act(async () => doc.undo.undo());
      expect(resolvedEffect('instance').color?.a).toBe(0.2);
      await act(async () => doc.undo.undo());
      expect(resolvedEffect('instance').color?.a).toBe(64 / 255);
      expect(resolvedEffect('peer').color?.a).toBe(64 / 255);
    },
  );

  it.each([{ ids: ['a'] }, { ids: ['a', 'b'] }])(
    'keeps the independent opacity source when editing RGB for selection $ids',
    async ({ ids }) => {
      const { doc, user } = await renderWithDoc(
        <PropertyPanelSelectionHarness ids={ids} component={EffectsInputs} />,
        { setup: seed },
      );
      await user.click(
        screen.getByRole('button', { name: 'Effect 1 details' }),
      );
      await user.click(
        screen.getByRole('button', {
          name: 'Use token reference for Effect 1 opacity',
        }),
      );
      await user.click(await screen.findByRole('button', { name: 'soft' }));
      await waitFor(() => expect(effect(doc, 'a').color?.a).toBe(0.2));
      const before = doc.undo.undoStackLength;
      const hex = screen.getByRole('textbox', {
        name: 'Hex color: Effect 1 color',
      });
      await user.clear(hex);
      await user.type(hex, '#00FF00{Enter}');
      await waitFor(() => {
        for (const id of ids) {
          expect(effect(doc, id).color).toEqual({ r: 0, g: 1, b: 0, a: 0.2 });
          expect(source(doc, id)).toMatchObject({
            modifier: { type: 'alpha', value: '{soft}' },
          });
        }
      });
      expect(doc.undo.undoStackLength).toBe(before + 1);
      await act(async () => doc.undo.undo());
      expect(effect(doc, 'a').color).toEqual({ r: 1, g: 0, b: 0, a: 0.2 });
      await act(async () => doc.undo.redo());
      await act(async () =>
        runWorkspaceAction(doc, 'Update opacity', (mutation) => {
          setTestToken(doc.tokenStore, 'colors', 'soft', {
            name: 'soft',
            type: 'opacity',
            value: { type: 'opacity', source: '0.6' },
          });
          propagateValueSources(doc, mutation, new Set(['soft']));
        }),
      );
      await waitFor(() => {
        for (const id of ids)
          expect(effect(doc, id).color).toEqual({ r: 0, g: 1, b: 0, a: 0.6 });
      });
      await user.clear(
        screen.getByRole('textbox', { name: 'Effect 1 opacity' }),
      );
      await user.keyboard('{Enter}');
      await waitFor(() => {
        expect(effect(doc, 'a').color?.a).toBe(64 / 255);
        if (ids.includes('b'))
          expect(effect(doc, 'b').color?.a).toBe(128 / 255);
      });
    },
  );

  it('refuses RGB edits while their retained opacity driver is incompatible', async () => {
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness ids={['a']} component={EffectsInputs} />,
      { setup: seed },
    );
    await user.click(screen.getByRole('button', { name: 'Effect 1 details' }));
    const opacity = screen.getByRole('textbox', { name: 'Effect 1 opacity' });
    await user.clear(opacity);
    await user.type(opacity, '{{soft}{Enter}');
    await waitFor(() => expect(effect(doc, 'a').color?.a).toBe(0.2));
    await act(async () =>
      runWorkspaceAction(doc, 'Change opacity Token type', (mutation) => {
        setTestToken(doc.tokenStore, 'colors', 'soft', {
          name: 'soft',
          type: 'sizing',
          value: { type: 'sizing', source: '0.75' },
        });
        propagateValueSources(doc, mutation, new Set(['soft']));
      }),
    );
    expect(effect(doc, 'a').color?.a).toBe(0.2);
    const before = doc.undo.undoStackLength;
    const hex = screen.getByRole('textbox', {
      name: 'Hex color: Effect 1 color',
    });
    await user.clear(hex);
    await user.type(hex, '#00FF00{Enter}');
    expect(effect(doc, 'a').color).toEqual({ r: 1, g: 0, b: 0, a: 0.2 });
    expect(source(doc, 'a')).toMatchObject({
      source: '{red}',
      modifier: { type: 'alpha', value: '{soft}' },
    });
    expect(doc.undo.undoStackLength).toBe(before);
  });

  it('lets RGB replace an unresolved color source while keeping an opacity token', async () => {
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness ids={['a']} component={EffectsInputs} />,
      { setup: seed },
    );
    await user.click(screen.getByRole('button', { name: 'Effect 1 details' }));
    await user.click(
      screen.getByRole('button', {
        name: 'Use token reference for Effect 1 opacity',
      }),
    );
    await user.click(await screen.findByRole('button', { name: 'soft' }));
    await waitFor(() => expect(effect(doc, 'a').color?.a).toBe(0.2));
    await act(async () =>
      runWorkspaceAction(doc, 'Break color reference', (mutation) => {
        setTestToken(doc.tokenStore, 'colors', 'red', {
          name: 'red',
          type: 'color',
          value: { type: 'color', source: '{missing}' },
        });
        propagateValueSources(doc, mutation, new Set(['red']));
      }),
    );
    const hex = screen.getByRole('textbox', {
      name: 'Hex color: Effect 1 color',
    });
    await user.clear(hex);
    await user.type(hex, '#00FF00{Enter}');
    await waitFor(() =>
      expect(effect(doc, 'a').color).toEqual({ r: 0, g: 1, b: 0, a: 0.2 }),
    );
    expect(source(doc, 'a')).toMatchObject({
      modifier: { type: 'alpha', value: '{soft}' },
    });
  });

  it('edits all selected shadows while keeping each color binding in one undo step', async () => {
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['a', 'b']}
        component={EffectsInputs}
      />,
      { setup: seed },
    );
    const before = doc.undo.undoStackLength;
    await user.click(screen.getByRole('button', { name: 'Effect 1 details' }));
    const opacity = screen.getByRole('textbox', { name: 'Effect 1 opacity' });
    await user.clear(opacity);
    await user.type(opacity, '40%{Enter}');
    await waitFor(() => {
      expect(effect(doc, 'a').color).toEqual({ r: 1, g: 0, b: 0, a: 0.4 });
      expect(effect(doc, 'b').color).toEqual({ r: 0, g: 0, b: 1, a: 0.4 });
    });
    expect(source(doc, 'a')).toMatchObject({
      source: '{red}',
      modifier: { type: 'alpha', value: '40%' },
    });
    expect(source(doc, 'b')).toMatchObject({
      source: '{blue}',
      modifier: { type: 'alpha', value: '40%' },
    });
    expect(doc.undo.undoStackLength).toBe(before + 1);
    await act(async () => doc.undo.undo());
    expect(effect(doc, 'a').color?.a).toBe(64 / 255);
    expect(effect(doc, 'b').color?.a).toBe(128 / 255);
    expect(source(doc, 'a')).not.toHaveProperty('modifier');
    expect(source(doc, 'b')).not.toHaveProperty('modifier');
  });
});
