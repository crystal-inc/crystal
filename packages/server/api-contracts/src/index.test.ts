import { describe, expect, it } from 'vitest';
import { apiContract } from './index';

describe('public API contract cutover', () => {
  it('publishes the product surfaces and the frozen frontierRun v2 contract only', () => {
    expect(Object.keys(apiContract).sort()).toEqual([
      'ai',
      'canvasAutocomplete',
      'capture',
      'frontierDev',
      'frontierRun',
      'profile',
      'specializedWork',
    ]);
    // The draft route is server-private; the legacy accept/commit design write
    // path is not published at all — `frontierRun` is the v2 surface.
    expect(apiContract).not.toHaveProperty('frontierDraft');
    expect(apiContract.frontierRun).toHaveProperty('start');
    expect(apiContract.frontierRun).not.toHaveProperty('accept');
    expect(apiContract.frontierRun).not.toHaveProperty('commit');
  });
});
