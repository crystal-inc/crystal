import { describe, expect, it } from 'vitest';
import { apiContract } from './index';

describe('public API contract cutover', () => {
  it('publishes the product surfaces and the frozen frontierRun v2 contract only', () => {
    expect(Object.keys(apiContract).sort()).toEqual([
      'ai',
      'appUsage',
      'canvasAutocomplete',
      'capture',
      'frontierRun',
      'localAi',
      'onboarding',
      'profile',
      'specializedWork',
    ]);
    // Retired generation experiments must not re-enter the product registry.
    expect(apiContract).not.toHaveProperty('frontierDraft');
    expect(apiContract).not.toHaveProperty('frontierDev');
    expect(apiContract).not.toHaveProperty('frontierAttended');
    expect(apiContract.frontierRun).toHaveProperty('start');
    expect(apiContract.frontierRun).not.toHaveProperty('accept');
    expect(apiContract.frontierRun).not.toHaveProperty('commit');
  });
});
