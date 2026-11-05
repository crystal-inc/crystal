import { expect, it } from 'vitest';
import { buildStarterKit } from '@/features/tokens/shared/operations/starterKit';
import { buildSetsTree } from '@/features/tokens/shared/setsTree';

it('groups shared shadcn tokens beside Light and Dark without a parent-named set', () => {
  let sequence = 0;
  const kit = buildStarterKit(
    {
      token: () => `token-${++sequence}`,
      entity: () => `entity-${++sequence}`,
    },
    'shadcn',
  );
  const sets = kit.tokenSetOrder.map((id) => kit.tokenSets[id]!);
  expect(sets.map((set) => set.name)).toEqual([
    'shadcn/ui / Core',
    'shadcn/ui / Light',
    'shadcn/ui / Dark',
  ]);
  const leaves = buildSetsTree(sets).filter((node) => node.kind === 'leaf');
  expect(leaves.map((node) => node.label.trim())).toEqual([
    'Core',
    'Light',
    'Dark',
  ]);
  expect(leaves.map((node) => node.parentPath)).toEqual([
    leaves[0]!.parentPath,
    leaves[0]!.parentPath,
    leaves[0]!.parentPath,
  ]);
  const core = sets[0]!;
  expect(
    Object.values(kit.tokens)
      .filter((token) => token.tokenSetId === core.id)
      .map((token) => token.path),
  ).toEqual([
    'radius.base',
    'radius.sm',
    'radius.md',
    'radius.lg',
    'radius.xl',
    'radius.2xl',
    'radius.3xl',
    'radius.4xl',
  ]);
  for (const theme of Object.values(kit.themes)) {
    expect(theme.tokenSetStatuses[core.id]).toBe('enabled');
    expect(theme.tokenSetStatuses[sets[1]!.id]).toBe(
      theme.name === 'Light' ? 'enabled' : 'disabled',
    );
    expect(theme.tokenSetStatuses[sets[2]!.id]).toBe(
      theme.name === 'Dark' ? 'enabled' : 'disabled',
    );
  }
});
