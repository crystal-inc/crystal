import { StrictMode } from 'react';
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { nodeSceneTarget, sceneTargetKey } from '@repo/engine/scene';
import { useCollectionIntentIdentities } from '@/features/editor/ui/properties/hooks/useCollectionIntentIdentities';

const generation = vi.hoisted(() => ({ calls: 0 }));
vi.mock('@repo/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/shared')>();
  return { ...actual, generateId: () => `intent-${++generation.calls}` };
});
it('allocates only on edits, keeps snapshot identities stable, and releases the owner', () => {
  const target = nodeSceneTarget('one');
  const key = sceneTargetKey(target);
  const targets = [{ target }];
  const items = new Map([[key, [{}, { referenceId: 'existing' }, {}]]]);
  generation.calls = 0;
  const hook = renderHook(
    ({ items, targets }) => useCollectionIntentIdentities(items, targets),
    {
      initialProps: { items, targets },
      wrapper: ({ children }) => <StrictMode>{children}</StrictMode>,
    },
  );
  try {
    for (let i = 0; i < 20; i++) hook.rerender({ items, targets });
    expect(generation.calls).toBe(0);
    const first = hook.result.current;
    expect(first.itemId(key, 99)).toBeUndefined();
    expect(first.itemId('outside', 0)).toBeUndefined();
    expect(generation.calls).toBe(0);
    const row = first.itemId(key, 0);
    expect(first.itemId(key, 0)).toBe(row);
    expect(first.itemId(key, 1)).toBe('existing');
    const collapsed = first.collapseId(key);
    expect(first.collapseId(key)).toBe(collapsed);
    expect(collapsed).not.toBe(row);
    expect(generation.calls).toBe(2);
    expect(first.itemId(key, 2)).not.toBe(row);
    expect(generation.calls).toBe(3);
    hook.rerender({ items: new Map(items), targets });
    expect(hook.result.current.itemId(key, 0)).not.toBe(row);
    // An older still-owned callback keeps its own source snapshot intact.
    expect(first.itemId(key, 0)).toBe(row);
    hook.rerender({ items, targets: [] });
    expect(hook.result.current.itemId(key, 0)).toBeUndefined();
    expect(() => hook.result.current.collapseId(key)).toThrow(
      'outside its selection',
    );
    hook.unmount();
    expect(() => first.itemId(key, 0)).toThrow('unmounted');
    const next = renderHook(() =>
      useCollectionIntentIdentities(items, targets),
    );
    try {
      expect(next.result.current.itemId(key, 0)).not.toBe(row);
    } finally {
      next.unmount();
    }
  } finally {
    hook.unmount();
  }
});
