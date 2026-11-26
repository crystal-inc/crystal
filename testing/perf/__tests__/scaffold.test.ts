import { describe, expect, it } from 'vitest';
import { PERF_HARNESS_VERSION } from '../src/index';

describe('perf harness scaffold', () => {
  it('exposes a version', () => {
    expect(PERF_HARNESS_VERSION).toBe(3);
  });

  it('runs in a DOM environment', () => {
    expect(typeof document.createElement).toBe('function');
  });
});
