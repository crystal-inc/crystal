import { afterEach, describe, expect, it } from 'vitest';
import React from 'react';
import { cleanup, screen } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { createDefaultStroke, solidFill } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { FillInputs } from '@/features/editor/ui/properties/sections/FillInputs';
import { StrokeInputs } from '@/features/editor/ui/properties/sections/StrokeInputs';
import { EffectsInputs } from '@/features/editor/ui/properties/sections/EffectsInputs';
import { renderWithDoc } from '../../../../_test-utils';

afterEach(() => cleanup());

describe('appearance collection accessibility', () => {
  it('exposes indexed fill, stroke, and effect controls', async () => {
    const rendered = await renderWithDoc(<div />);
    const { doc, user } = rendered;
    const page = doc.getPages()[0]!;
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      fills: {
        fills: [
          solidFill({ r: 1, g: 0, b: 0, a: 1 }),
          solidFill({ r: 0, g: 1, b: 0, a: 1 }),
        ],
      },
      strokes: {
        strokes: [
          createDefaultStroke(),
          { ...createDefaultStroke(), weight: uniformValue(2) },
        ],
      },
      effects: {
        effects: [
          {
            type: 'dropShadow',
            visible: true,
            color: { r: 0, g: 0, b: 0, a: 1 },
            offset: { x: 3, y: 4 },
            radius: 5,
            spread: 6,
          },
          { type: 'blur', visible: true, radius: 7 },
        ],
      },
    });
    page.sceneGraph.addNode(rect);
    attachSceneGraph(page.sceneGraph);

    rendered.rerender(
      <>
        <FillInputs ids={[rect.id]} />
        <StrokeInputs ids={[rect.id]} />
        <EffectsInputs ids={[rect.id]} />
      </>,
    );

    expect(screen.getByRole('group', { name: 'Fill 1' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Fill 2' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Fill 1 color' }) as HTMLButtonElement).value).toBe('#ff0000');
    expect((screen.getByLabelText('Fill 1 opacity') as HTMLInputElement).value).toBe('100');
    expect(screen.getByRole('button', { name: 'Hide fill 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove fill 1' })).toBeTruthy();

    expect(screen.getByRole('group', { name: 'Stroke 1' })).toBeTruthy();
    expect((screen.getByLabelText('Stroke 1 width') as HTMLInputElement).value).toBe('1');
    expect((screen.getByLabelText('Stroke 2 width') as HTMLInputElement).value).toBe('2');

    expect(screen.getByRole('group', { name: 'Effect 1' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Effect 1 details' }) as HTMLButtonElement).value).toBe('Drop Shadow');
    expect(screen.getByRole('button', { name: 'Remove effect 1' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Effect 1 details' }));
    expect(screen.getByRole('button', { name: 'Effect 1 color' })).toBeTruthy();
    expect(screen.getByLabelText('Effect 1 offset x')).toBeTruthy();
    expect(screen.getByLabelText('Effect 1 offset y')).toBeTruthy();
    expect(screen.getByLabelText('Effect 1 radius')).toBeTruthy();
    expect(screen.getByLabelText('Effect 1 spread')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Effect 2 details' }));
    expect(screen.getByLabelText('Effect 2 radius')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Fill 1 color' }));
    expect(screen.getByRole('textbox', { name: 'Hex color' })).toBeTruthy();
  });
});
