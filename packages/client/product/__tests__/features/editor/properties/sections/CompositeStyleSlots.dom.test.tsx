import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { createDefaultStroke, strokeScalarWidth } from '@repo/paint';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { EffectsInputs } from '@/features/editor/ui/properties/sections/EffectsInputs';
import { StrokeInputs } from '@/features/editor/ui/properties/sections/StrokeInputs';
import { renderWithDoc } from '../../../../_test-utils';
import { addTestSet } from '../../../../_tokenTestUtils';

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
        type: 'shadow',
        value: {
          type: 'shadow',
          parts: { type: 'dropShadow', color: '#00000040', x: '0', y: '8', blur: '16', spread: '0' },
        },
      },
      'stroke.bold': {
        name: 'stroke.bold',
        type: 'stroke',
        value: { type: 'stroke', parts: { color: '#ff0000ff', width: '3', style: 'solid' } },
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

const node = (doc: WorkspaceDoc) => doc.getPages()[0]!.sceneGraph.getNode('rect')!;

async function pickStyle(
  user: Awaited<ReturnType<typeof renderSections>>['user'],
  name: string,
  path: string,
) {
  await user.click(screen.getByRole('button', { name: `Token binding: ${name}` }));
  const picker = await screen.findByRole('dialog', { name: 'Token picker' });
  await user.click(within(picker).getByRole('button', { name: path }));
}

describe('composite style slots on section headers', () => {
  it("Effects binds a Shadow Token to the node's shadows", async () => {
    const { doc, user } = await renderSections();
    await pickStyle(user, 'Shadow style', 'shadow.lg');

    await waitFor(() => expect(node(doc).components.effects?.effects[0]?.radius).toBe(16));
    expect(
      screen.getByRole('button', { name: 'Token binding: Shadow style' }).getAttribute('value'),
    ).toBe('shadow.lg');
  });

  it("Stroke binds a Stroke Token to the node's strokes", async () => {
    const { doc, user } = await renderSections();
    await pickStyle(user, 'Stroke style', 'stroke.bold');

    await waitFor(() =>
      expect(strokeScalarWidth(node(doc).components.strokes!.strokes[0]!.weight)).toBe(3),
    );
    expect(
      screen.getByRole('button', { name: 'Token binding: Stroke style' }).getAttribute('value'),
    ).toBe('stroke.bold');
  });

  it('a colour driven by the Stroke style shows its hex and names the style, with no pill', async () => {
    const { doc, user } = await renderSections();
    await pickStyle(user, 'Stroke style', 'stroke.bold');
    await waitFor(() =>
      expect(strokeScalarWidth(node(doc).components.strokes!.strokes[0]!.weight)).toBe(3),
    );

    const colour = screen.getByRole('button', { name: 'Token binding: Stroke 1 color' });
    expect(colour.getAttribute('value')).toBe('stroke.bold');
    expect(colour.getAttribute('title')).toBe('From style stroke.bold');
    expect(colour.textContent).toBe('#FF0000');
    expect(screen.queryByRole('button', { name: 'Detach token from Stroke 1 color' })).toBeNull();
  });

  it('a shadow colour driven by the Shadow style shows its hex, not a pill', async () => {
    const { doc, user } = await renderSections();
    await pickStyle(user, 'Shadow style', 'shadow.lg');
    await waitFor(() => expect(node(doc).components.effects?.effects[0]?.radius).toBe(16));

    await user.click(screen.getByRole('button', { name: 'Effect 1 details' }));
    const colour = screen.getByRole('button', { name: 'Token binding: Effect 1 color' });
    expect(colour.getAttribute('value')).toBe('shadow.lg');
    expect(colour.textContent).toBe('#000000');
    expect(screen.queryByRole('button', { name: 'Detach token from Effect 1 color' })).toBeNull();
  });

  it('offers no style slot while the node has no shadow and no stroke', async () => {
    await renderSections(false);
    expect(screen.queryByRole('button', { name: 'Token binding: Shadow style' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Token binding: Stroke style' })).toBeNull();
  });
});
