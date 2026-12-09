import { describe, expect, it } from 'vitest';
import { agentContract } from './agent/contract';
import { apiContract, AgentModelDiscoverySchema } from './index';

describe('public API contract', () => {
  it('publishes the agent and product surfaces', () => {
    expect(Object.keys(apiContract).sort()).toEqual([
      'agent',
      'agentDocument',
      'appUsage',
      'canvasAutocomplete',
      'capture',
      'catalog',
      'externalDocument',
      'imageSearch',
      'localAi',
      'notifications',
      'onboarding',
      'productAnalytics',
      'profile',
      'sharing',
      'teams',
      'tour',
    ]);
    expect(apiContract.agent).toBe(agentContract);
    expect(Object.keys(apiContract.localAi).sort()).toEqual([
      'assignmentStatus',
      'claim',
      'connect',
      'deviceChallenge',
      'disconnect',
      'executionFailed',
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
