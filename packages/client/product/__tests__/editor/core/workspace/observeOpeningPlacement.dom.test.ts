import { expect, it, vi } from 'vitest';
import { observeOpeningPlacement } from '@/features/editor/core/workspace/observeOpeningPlacement';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

it('reports an opening moved by its placement style, even at an unchanged size', async () => {
  const opening = document.createElement('div');
  opening.style.cssText =
    'left: 12px; top: 48px; width: 780px; height: 1014px;';
  document.body.append(opening);
  const moved = vi.fn();
  const stop = observeOpeningPlacement(opening, moved);

  opening.style.left = '918px';
  await settle();
  expect(moved).toHaveBeenCalledTimes(1);

  stop();
  opening.style.left = '12px';
  await settle();
  expect(moved).toHaveBeenCalledTimes(1);
});
