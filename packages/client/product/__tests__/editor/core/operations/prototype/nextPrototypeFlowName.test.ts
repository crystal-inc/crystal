import { describe, expect, it } from 'vitest';
import { nextPrototypeFlowName } from '@/features/editor/core/operations/prototype/nextPrototypeFlowName';

describe('nextPrototypeFlowName', () => {
  it('starts at Flow 1', () => {
    expect(nextPrototypeFlowName([])).toBe('Flow 1');
  });

  it('takes the smallest free number', () => {
    expect(nextPrototypeFlowName(['Flow 1', 'Flow 3'])).toBe('Flow 2');
    expect(nextPrototypeFlowName(['Flow 2', 'Flow 1'])).toBe('Flow 3');
  });

  it('counts only names of exactly the default shape', () => {
    expect(
      nextPrototypeFlowName(['Onboarding', 'Flow 1b', 'flow 1', 'Flow']),
    ).toBe('Flow 1');
    expect(nextPrototypeFlowName([' Flow 1 '])).toBe('Flow 2');
  });
});
