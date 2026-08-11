import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { renderWithDoc } from '../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';

afterEach(cleanup);

describe('TransformInputs layout', () => {
  it('combines position, size, rotation, and transform actions', async () => {
    const { container } = await renderWithDoc(
      <TransformInputs ids={['node']} />,
      {
        setup: (doc) => {
          const page = doc.getPages()[0]!;
          page.sceneGraph.addNode({
            ...createNode('frame', {
              transform: {
                x: 10,
                y: 20,
                width: 100,
                height: 80,
                rotation: 0,
              },
            }),
            id: 'node',
          });
          attachSceneGraph(page.sceneGraph);
        },
      },
    );

    expect(
      screen.queryByRole('button', { name: 'Position & Layout' }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: 'Position' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Layout' })).toBeNull();

    const transformSection = container.querySelector(
      '[data-transform-section]',
    );
    expect(transformSection).not.toBeNull();
    expect(transformSection?.classList.contains('pt-2.5')).toBe(true);

    const position = container.querySelector(
      '[data-transform-column="position"]',
    );
    const layout = container.querySelector('[data-transform-column="layout"]');
    const actions = container.querySelector('[data-transform-actions]');
    const autoLayoutNone = screen.getByTitle('No layout');
    const autoLayoutModes = autoLayoutNone.parentElement;

    expect(position?.contains(screen.getByLabelText('X'))).toBe(true);
    expect(position?.contains(screen.getByLabelText('Y'))).toBe(true);
    expect(layout?.contains(screen.getByLabelText('W'))).toBe(true);
    expect(layout?.contains(screen.getByLabelText('H'))).toBe(true);
    expect(actions?.contains(screen.getByLabelText('Rotation'))).toBe(true);
    expect(autoLayoutModes?.classList.contains('overflow-hidden')).toBe(true);
    expect(autoLayoutModes?.classList.contains('p-0.5')).toBe(false);
    expect(autoLayoutModes?.classList.contains('gap-0.5')).toBe(false);
    // The separator is per-segment, not a blanket `button+button` rule on the
    // track: the segment next to the active one must drop it, or its border
    // doubles up against the active segment's own outline.
    expect(
      autoLayoutModes?.classList.contains(
        '[&>button+button]:border-[var(--panel-separator)]',
      ),
    ).toBe(false);
    expect(autoLayoutNone.classList.contains('border-l')).toBe(false);
    expect(
      screen
        .getByTitle('Vertical layout')
        .classList.contains('border-[var(--panel-separator)]'),
    ).toBe(false);
    expect(
      screen
        .getByTitle('Horizontal layout')
        .classList.contains('border-[var(--panel-separator)]'),
    ).toBe(true);
    // End segments carry the track's radius so the active outline follows the
    // rounding instead of being clipped square at the corners.
    expect(autoLayoutNone.classList.contains('first:rounded-l-md')).toBe(true);
    expect(autoLayoutNone.classList.contains('bg-[var(--panel-bg)]')).toBe(
      true,
    );
    expect(autoLayoutNone.classList.contains('ring-1')).toBe(true);
    expect(
      autoLayoutNone.classList.contains('ring-[var(--panel-border)]'),
    ).toBe(true);
    expect(autoLayoutNone.classList.contains('shadow-sm')).toBe(false);
    expect(autoLayoutModes?.parentElement?.classList.contains('mb-0.5')).toBe(
      true,
    );
    expect(
      autoLayoutModes!.compareDocumentPosition(position!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const rotate90 = screen.getByRole('button', { name: 'Rotate 90°' });
    const flipHorizontal = screen.getByRole('button', {
      name: 'Flip horizontal',
    });
    const flipVertical = screen.getByRole('button', {
      name: 'Flip vertical',
    });
    for (const action of [rotate90, flipHorizontal, flipVertical]) {
      expect(action.classList.contains('hover:bg-[var(--panel-bg)]')).toBe(
        true,
      );
      expect(action.classList.contains('hover:ring-1')).toBe(true);
      expect(action.classList.contains('hover:bg-surface-hover')).toBe(false);
    }
  });
});
