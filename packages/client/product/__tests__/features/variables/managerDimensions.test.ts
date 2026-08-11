import { describe, expect, it } from 'vitest';
import {
  MANAGER_MINIMIZED_STYLE,
  MANAGER_MODAL_H,
  MANAGER_MODAL_STYLE,
  MANAGER_MODAL_W,
} from '@/features/variables/manager/dimensions';

describe('VariableManager modal dimensions', () => {
  it('pins the constants (560 × 480)', () => {
    expect(MANAGER_MODAL_W).toBe(560);
    expect(MANAGER_MODAL_H).toBe(480);
  });

  it('derives dialog styles from the shared dimensions', () => {
    expect(MANAGER_MODAL_STYLE).toEqual({
      width: MANAGER_MODAL_W,
      height: MANAGER_MODAL_H,
    });
    expect(MANAGER_MINIMIZED_STYLE).toEqual({ width: 200 });
  });
});
