import { describe, expect, it } from 'vitest';
import { apiContract, AgentModelDiscoverySchema } from './index';

describe('public API contract', () => {
  it('publishes the agent and product surfaces', () => {
    expect(Object.keys(apiContract).sort()).toEqual([
      'agent',
      'appUsage',
      'canvasAutocomplete',
      'capture',
      'catalog',
      'localAi',
      'notifications',
      'onboarding',
      'profile',
      'sharing',
      'teams',
    ]);
    expect(Object.keys(apiContract.localAi).sort()).toEqual([
      'assignmentStatus',
      'claim',
      'connect',
      'deviceChallenge',
      'disconnect',
      'publish',
      'started',
      'updateDiscovery',
    ]);
  });

  it('still publishes device model discovery', () => {
    expect(
      AgentModelDiscoverySchema.parse({ models: [], diagnostics: [] }),
    ).toEqual({
      models: [],
      diagnostics: [],
    });
  });
});
