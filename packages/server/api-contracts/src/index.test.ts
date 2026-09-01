import { describe, expect, it } from 'vitest';
import { apiContract } from './index';

describe('public API contract cutover', () => {
  it('does not advertise the unmounted legacy frontier-dev route', () => {
    expect(apiContract).not.toHaveProperty('frontierDev');
    expect(Object.keys(apiContract)).toEqual(['ai', 'capture', 'frontierRun']);
  });
});
