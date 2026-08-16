/**
 * §10.5 leaves ONE advanced surface. The workbench used to be hosted two ways —
 * docked, and inside a floating draggable Dialog — and carried a `variant` seam
 * plus a `toolbarEnd` slot so each host could supply its own chrome.
 *
 * Deleting the floating host does not by itself delete that seam, and a
 * callerless `'dialog'` branch is exactly the "partially independent
 * implementation" §10.5 removes: it reads as a supported configuration. This
 * pins that the workbench has one shape, at compile time — which is the only
 * place the claim is expressible.
 */
import { describe, expectTypeOf, it } from 'vitest';
import { VariablesWorkbench } from '@/features/variables/manager/components/VariablesWorkbench';

describe('VariablesWorkbench', () => {
  it('is hosted exactly one way, so it takes no host-shaped props', () => {
    expectTypeOf(VariablesWorkbench).parameters.toEqualTypeOf<[]>();
  });
});
