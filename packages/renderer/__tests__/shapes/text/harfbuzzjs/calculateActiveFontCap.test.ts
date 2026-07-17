import { describe, it, expect, afterEach } from 'vitest';
import { calculateActiveFontCap } from '../../../../src/shapes/text/harfbuzzjs/calculateActiveFontCap';

const original = globalThis.navigator;
afterEach(() => {
  Object.defineProperty(globalThis, 'navigator', { value: original, configurable: true });
});

function withDeviceMemory(gb: number | undefined) {
  Object.defineProperty(globalThis, 'navigator', {
    value: { ...original, deviceMemory: gb },
    configurable: true,
  });
}

describe('calculateActiveFontCap', () => {
  it('returns floor 8 when deviceMemory is 2 (mobile)', () => {
    withDeviceMemory(2);
    expect(calculateActiveFontCap()).toBe(8);
  });

  it('returns 16 for 4GB device', () => {
    withDeviceMemory(4);
    expect(calculateActiveFontCap()).toBe(16);
  });

  it('caps at 25 for 8GB+ desktop', () => {
    withDeviceMemory(8);
    expect(calculateActiveFontCap()).toBe(25);
  });

  it('caps at 25 for 32GB workstation (no benefit from more)', () => {
    withDeviceMemory(32);
    expect(calculateActiveFontCap()).toBe(25);
  });

  it('defaults to 4GB-equivalent when navigator.deviceMemory is unavailable', () => {
    withDeviceMemory(undefined);
    expect(calculateActiveFontCap()).toBe(16);
  });

  it('falls back to 4GB-equivalent when deviceMemory is NaN (spoofed/malformed)', () => {
    withDeviceMemory(Number.NaN);
    expect(calculateActiveFontCap()).toBe(16);
  });

  it('falls back to 4GB-equivalent when deviceMemory is 0 or negative', () => {
    withDeviceMemory(0);
    expect(calculateActiveFontCap()).toBe(16);
    withDeviceMemory(-1);
    expect(calculateActiveFontCap()).toBe(16);
  });
});
