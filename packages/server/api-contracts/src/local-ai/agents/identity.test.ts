import { describe, expect, it } from 'vitest';
import { AgentModelSummarySchema } from '../discovery';
import {
  DeviceAgentAdapterIdSchema,
  ManagedProviderSchema,
} from '../providers/identity';
import {
  AcpAgentIdSchema,
  AgentIdSchema,
  acpAgentId,
  agentIdOfDeviceAdapter,
  parseAgentId,
} from './identity';

describe('agent identity', () => {
  it.each([
    ['claude', { kind: 'native', provider: 'claude' }],
    ['codex', { kind: 'native', provider: 'codex' }],
    ['acp:gemini', { kind: 'acp', registryId: 'gemini' }],
    ['acp:mistral-vibe', { kind: 'acp', registryId: 'mistral-vibe' }],
    ['acp:', null],
    ['acp:Gemini', null],
    ['acp:-gemini', null],
    [`acp:a${'b'.repeat(64)}`, null],
    ['gemini', null],
    ['codex-cli', null],
  ])('parses agent id %s', (value, expected) => {
    expect(parseAgentId(value)).toEqual(expected);
    expect(AgentIdSchema.safeParse(value).success).toBe(expected !== null);
  });

  it.each([
    ['claude-code-cli', 'claude'],
    ['codex-cli', 'codex'],
    ['acp:gemini', 'acp:gemini'],
    ['acp:', null],
    ['gpt', null],
  ])('maps device adapter %s to agent %s', (adapterId, expected) => {
    expect(agentIdOfDeviceAdapter(adapterId)).toBe(expected);
  });

  it('accepts only ACP agent ids as installable', () => {
    expect(AcpAgentIdSchema.safeParse('acp:gemini').success).toBe(true);
    expect(AcpAgentIdSchema.safeParse('claude').success).toBe(false);
  });

  it('builds an ACP agent id only from a registry id', () => {
    expect(acpAgentId('opencode')).toBe('acp:opencode');
    expect(() => acpAgentId('Open Code')).toThrow('INVALID_ACP_REGISTRY_ID');
  });

  // Contract pin: the hosted server parses these in localAi.connect/updateDiscovery.
  it('keeps the server-bound device vocabulary at its released values', () => {
    expect(ManagedProviderSchema.options).toEqual(['codex', 'claude']);
    expect(DeviceAgentAdapterIdSchema.options).toEqual([
      'codex-cli',
      'claude-code-cli',
    ]);
    const model = {
      id: 'device:acp:gemini:default',
      executionLocation: 'device',
      availability: 'available',
      displayName: 'Gemini CLI',
      deviceModel: {
        adapterId: 'acp:gemini',
        runtimeModelId: 'default',
        capabilities: {
          streaming: true,
          tools: true,
          structuredOutput: false,
          vision: true,
        },
      },
    };
    expect(AgentModelSummarySchema.safeParse(model).success).toBe(false);
    expect(
      AgentModelSummarySchema.safeParse({
        ...model,
        deviceModel: { ...model.deviceModel, adapterId: 'codex-cli' },
      }).success,
    ).toBe(true);
  });
});
