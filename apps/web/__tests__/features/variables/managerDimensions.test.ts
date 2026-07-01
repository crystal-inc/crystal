/**
 * Drift guard: MANAGER_MODAL_W / MANAGER_MODAL_H MUST match the literal
 * `w-[560px] h-[480px]` Tailwind classes on the expanded Dialog in
 * `VariableManager.tsx`. Tailwind reads only literal arbitrary-value classes, so
 * the className can't import these constants — this assertion is what keeps the
 * anchor-clamp math and the rendered size in lockstep.
 */
import { describe, expect, it } from 'vitest';
import { MANAGER_MODAL_W, MANAGER_MODAL_H } from '@/features/variables/manager/dimensions';

describe('VariableManager modal dimensions', () => {
  it('match the Dialog className (560 × 480)', () => {
    expect(MANAGER_MODAL_W).toBe(560);
    expect(MANAGER_MODAL_H).toBe(480);
  });
});
