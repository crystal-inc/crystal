import { expect, it } from 'vitest';
import { ComponentSwapDependencies } from '../../src/scene/ComponentSwapDependencies';

it('follows swapped nested sources while keeping the same layer and property IDs local to their component', () => {
  const reads: string[] = [];
  const swaps = new ComponentSwapDependencies((id) => {
    reads.push(id);
    return id;
  });
  const path = ['frame', 'nested', 'child'];
  swaps.atLayer('card', path, (_, __, set) =>
    swaps.assign(set, 'caption', 'badge'),
  );
  swaps.layerSource('different-card', 'nested', 'other');
  swaps.layerSource('other', 'child', 'wrong');
  swaps.declare('wrong', 'caption');
  swaps.layerSource('card', 'nested', 'text-family');
  swaps.layerSource('text-family', 'child', 'text');
  expect(reads).toEqual([]);

  swaps.assign('card', 'swap', 'icon-family');
  swaps.declare('card', 'swap', 'nested');
  swaps.layerSource('icon-family', 'child', 'icon');
  swaps.declare('icon', 'caption');
  expect(reads).toEqual(['icon-family', 'badge']);
});

it('follows a long nested assignment iteratively when definitions arrive after the override', () => {
  const depth = 4096;
  const path = Array.from({ length: depth }, (_, i) => String(i));
  const swaps = new ComponentSwapDependencies((id) => id);
  const reached: string[] = [];
  swaps.atLayer('0', path, (_, __, source) => reached.push(source));
  for (const [i, id] of path.entries())
    swaps.layerSource(id, id, String(i + 1));
  expect(reached).toEqual([String(depth)]);
});
