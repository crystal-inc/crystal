import type { BuiltinEffect } from '@repo/paint';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { createDefaultStroke } from '@repo/paint';
import { createTestNode } from '@repo/engine/testing';
import { propagateValueSources, type WorkspaceDoc } from '@repo/workspace';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { EffectsInputs } from '@/features/editor/ui/properties/sections/EffectsInputs';
import { StrokeInputs } from '@/features/editor/ui/properties/sections/StrokeInputs';
import { renderWithDoc } from '../../../../_test-utils';
import { addTestSet, setTestToken } from '../../../../_tokenTestUtils';

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

function seed(doc: WorkspaceDoc, withStyles: boolean) {
  const graph = attachLiveTestScene(doc).sceneGraph;
  const rect = createTestNode(
    'rect',
    withStyles
      ? {
          strokes: { strokes: [createDefaultStroke()] },
          effects: {
            effects: [
              {
                type: 'dropShadow',
                visible: true,
                color: { r: 0, g: 0, b: 0, a: 0.25 },
                offset: { x: 0, y: 4 },
                radius: 8,
                spread: 0,
              },
            ],
          },
        }
      : {},
  );
  rect.id = 'rect';
  graph.addNode(rect);
  addTestSet(doc.tokenStore, {
    id: 'styles',
    name: 'Styles',
    tokens: {
      'shadow.lg': {
        name: 'shadow.lg',
        type: 'effect',
        value: {
          type: 'effect',
          parts: {
            type: 'dropShadow',
            color: '#00000040',
            x: '0',
            y: '8',
            radius: '16',
            spread: '0',
          },
        },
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
}

const renderSections = (withStyles = true) =>
  renderWithDoc(
    <>
      <PropertyPanelSelectionHarness ids={['rect']} component={StrokeInputs} />
      <PropertyPanelSelectionHarness ids={['rect']} component={EffectsInputs} />
    </>,
    { setup: (doc) => seed(doc, withStyles) },
  );

const node = (doc: WorkspaceDoc) =>
  doc.getPages()[0]!.sceneGraph.getNode('rect')!;

async function pickStyle(
  user: Awaited<ReturnType<typeof renderSections>>['user'],
  name: string,
  path: string,
) {
  await user.click(
    screen.getByRole('button', { name: `Token binding: ${name}` }),
  );
  const picker = await screen.findByRole('dialog', { name: 'Token picker' });
  await user.click(within(picker).getByRole('button', { name: path }));
}

describe('composite style slots on section headers', () => {
  it("Effects binds a Shadow Token to the node's shadows", async () => {
    const { doc, user } = await renderSections();
    await pickStyle(user, 'Effect 1', 'shadow.lg');

    await waitFor(() =>
      expect((node(doc).components.effects?.effects[0] as BuiltinEffect | undefined)?.radius).toBe(16),
    );
    expect(
      screen
        .getByRole('button', { name: 'Token binding: Effect 1' })
        .getAttribute('value'),
    ).toBe('shadow.lg');
  });

  it.each(['effect', 'color'] as const)(
    'overrides %s token alpha independently and restores it after clearing opacity',
    async (kind) => {
      const { doc, user } = await renderSections();
      await doc.atomic('Add opacity', () => {
        setTestToken(doc.tokenStore, 'styles', 'alpha.soft', {
          name: 'alpha.soft',
          type: 'opacity',
          value: { type: 'opacity', source: '0.2' },
        });
        setTestToken(doc.tokenStore, 'styles', 'palette.ink', {
          name: 'palette.ink',
          type: 'color',
          value: { type: 'color', source: '#ff000040' },
        });
      });
      if (kind === 'effect') await pickStyle(user, 'Effect 1', 'shadow.lg');
      await user.click(
        screen.getByRole('button', { name: 'Effect 1 details' }),
      );
      if (kind === 'color') {
        await user.click(
          screen.getByRole('button', { name: 'Token binding: Effect 1 color' }),
        );
        await user.click(
          await screen.findByRole('button', { name: 'palette.ink' }),
        );
        await user.keyboard('{Escape}');
      }
      const expectedSource =
        kind === 'effect' ? '{shadow.lg}' : '{palette.ink}';
      expect(
        screen.getByRole('textbox', { name: 'Effect 1 opacity' }),
      ).toHaveProperty('value', '25%');
      await user.click(
        screen.getByRole('button', {
          name: 'Use token reference for Effect 1 opacity',
        }),
      );
      await user.click(
        await screen.findByRole('button', { name: 'alpha.soft' }),
      );
      await waitFor(() =>
        expect((node(doc).components.effects?.effects[0] as BuiltinEffect | undefined)?.color?.a).toBe(0.2),
      );
      const source = () =>
        Object.values(node(doc).components.valueSources!.sources).find(
          (s) =>
            s.source === expectedSource &&
            (kind === 'color' || s.subField === 'color'),
        );
      expect(source()).toMatchObject({
        source: expectedSource,
        modifier: { type: 'alpha', value: '{alpha.soft}' },
      });
      await runWorkspaceAction(doc, 'Change opacity', (mutation) => {
        setTestToken(doc.tokenStore, 'styles', 'alpha.soft', {
          name: 'alpha.soft',
          type: 'opacity',
          value: { type: 'opacity', source: '0.4' },
        });
        propagateValueSources(doc, mutation, new Set(['alpha.soft']));
      });
      await waitFor(() =>
        expect((node(doc).components.effects?.effects[0] as BuiltinEffect | undefined)?.color?.a).toBe(0.4),
      );
      expect(source()?.source).toBe(expectedSource);
      await runWorkspaceAction(doc, 'Change color source', (mutation) => {
        const path = kind === 'effect' ? 'shadow.lg' : 'palette.ink';
        setTestToken(
          doc.tokenStore,
          'styles',
          path,
          kind === 'effect'
            ? {
                name: path,
                type: 'effect',
                value: {
                  type: 'effect',
                  parts: {
                    type: 'dropShadow',
                    color: '#0000ff80',
                    x: '0',
                    y: '8',
                    radius: '24',
                    spread: '0',
                  },
                },
              }
            : {
                name: path,
                type: 'color',
                value: { type: 'color', source: '#0000ff80' },
              },
        );
        propagateValueSources(doc, mutation, new Set([path]));
      });
      await waitFor(() =>
        expect((node(doc).components.effects?.effects[0] as BuiltinEffect | undefined)?.color).toMatchObject({
          r: 0,
          g: 0,
          b: 1,
          a: 0.4,
        }),
      );
      const input = screen.getByRole('textbox', { name: 'Effect 1 opacity' });
      await user.clear(input);
      await user.keyboard('{Enter}');
      await waitFor(() =>
        expect((node(doc).components.effects?.effects[0] as BuiltinEffect | undefined)?.color?.a).toBe(
          128 / 255,
        ),
      );
      expect(source()).toMatchObject({ source: expectedSource });
      expect(source()).not.toHaveProperty('modifier');
    },
  );

  it('the Stroke header offers no style slot — stroke settings live in the section', async () => {
    await renderSections();
    expect(
      screen.queryByRole('button', { name: 'Token binding: Stroke style' }),
    ).toBeNull();
  });

  it('a shadow colour driven by the Effect 1 shows its hex, not a pill', async () => {
    const { doc, user } = await renderSections();
    await pickStyle(user, 'Effect 1', 'shadow.lg');
    await waitFor(() =>
      expect((node(doc).components.effects?.effects[0] as BuiltinEffect | undefined)?.radius).toBe(16),
    );

    await user.click(screen.getByRole('button', { name: 'Effect 1 details' }));
    const colour = screen.getByRole('button', {
      name: 'Token binding: Effect 1 color',
    });
    expect(colour.getAttribute('value')).toBe('shadow.lg');
    expect(colour.textContent).toBe('');
    expect(
      screen
        .getByRole('textbox', { name: 'Hex color: Effect 1 color' })
        .getAttribute('value'),
    ).toBe('#000000');
    expect(
      screen.queryByRole('button', {
        name: 'Detach token from Effect 1 color',
      }),
    ).toBeNull();
  });

  it('detaches a bound effect when the user changes its kind in Properties', async () => {
    const { doc, user } = await renderSections();
    await pickStyle(user, 'Effect 1', 'shadow.lg');
    await waitFor(() =>
      expect((node(doc).components.effects?.effects[0] as BuiltinEffect | undefined)?.radius).toBe(16),
    );
    await user.click(screen.getByRole('combobox', { name: 'Effect 1 type' }));
    await user.click(screen.getByRole('option', { name: 'Blur' }));
    await waitFor(() =>
      expect(node(doc).components.effects?.effects[0]?.type).toBe('blur'),
    );
    await doc.atomic('Update effect token', () => {
      setTestToken(doc.tokenStore, 'styles', 'shadow.lg', {
        name: 'shadow.lg',
        type: 'effect',
        value: {
          type: 'effect',
          parts: {
            type: 'innerShadow',
            color: '#ff0000ff',
            x: '2',
            y: '3',
            radius: '32',
            spread: '1',
          },
        },
      });
    });
    const effect = node(doc).components.effects?.effects[0];
    expect(effect).toMatchObject({ type: 'blur', radius: 4, visible: true });
    expect(effect).not.toHaveProperty('color');
    expect(effect).not.toHaveProperty('offset');
    expect(effect).not.toHaveProperty('spread');
    expect(
      screen
        .getByRole('button', { name: 'Token binding: Effect 1' })
        .getAttribute('value'),
    ).toBe('unbound');
  });

  it('offers no style slot while the node has no shadow and no stroke', async () => {
    await renderSections(false);
    expect(
      screen.queryByRole('button', { name: 'Token binding: Effect 1' }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Token binding: Stroke style' }),
    ).toBeNull();
  });
});
