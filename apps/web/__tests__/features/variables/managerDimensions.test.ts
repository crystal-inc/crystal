/**
 * Two-way drift guard between the VariableManager modal size and the anchor
 * clamp. `MANAGER_MODAL_W/H` feed `anchorBesideTriggerFullyOnScreen` so the
 * pop-out opens fully on-screen; the Dialog itself renders at a LITERAL
 * `w-[560px] h-[480px]` (Tailwind reads only literal arbitrary-value classes, so
 * the className can't import the constants). Change one without the other and
 * one of these assertions fails:
 *  - the constants are pinned, so a constant edit is caught;
 *  - the className literal is asserted against the constants (by reading the
 *    source), so a className edit is caught too.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MANAGER_MODAL_W, MANAGER_MODAL_H } from '@/features/variables/manager/dimensions';

const managerSource = readFileSync(
  resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../src/features/variables/manager/components/VariableManager.tsx',
  ),
  'utf8',
);

describe('VariableManager modal dimensions', () => {
  it('pins the constants (560 × 480)', () => {
    expect(MANAGER_MODAL_W).toBe(560);
    expect(MANAGER_MODAL_H).toBe(480);
  });

  it('the Dialog className literal matches the constants (two-way)', () => {
    expect(managerSource).toContain(`w-[${MANAGER_MODAL_W}px]`);
    expect(managerSource).toContain(`h-[${MANAGER_MODAL_H}px]`);
  });
});
