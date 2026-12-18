import type {
  AgentCatalog,
  AgentCatalogEntry,
  AgentModelSummary,
} from '@repo/api-contracts';
import { describe, expect, it } from 'vitest';
import {
  pickerProviders,
  reconnectMethod,
  hasApiKeyMethod,
  signsInOnlyInTerminal,
  usesProviderRail,
} from '@/features/ai-agent/domain/deviceAgents';
import { modelPickerChoices } from '@/features/ai-agent/domain/modelPickerChoices';

function model(
  id: string,
  displayName: string,
  extra: Partial<AgentModelSummary> = {},
): AgentModelSummary {
  return {
    id,
    displayName,
    executionLocation: 'device',
    availability: 'available',
    ...extra,
  } as AgentModelSummary;
}

const claude = model('device:claude-code-cli:claude-opus-5', 'Claude Opus 5');
const codex = model('device:codex-cli:gpt-sol-5', 'GPT Sol 5');
const gemini = model('device:acp:gemini:pro', 'Gemini Pro', {
  availability: 'unavailable',
  unavailableReason: 'agent.provider-not-authenticated',
} as Partial<AgentModelSummary>);
const models = [gemini, codex, claude];

function catalog(everSignedIn: boolean): AgentCatalog {
  return {
    registry: 'current',
    agents: [
      { id: 'claude', displayName: 'Claude Code', tier: 'popular' },
      { id: 'codex', displayName: 'Codex', tier: 'popular' },
      {
        id: 'acp:gemini',
        displayName: 'Gemini CLI',
        tier: 'popular',
        ...(everSignedIn ? { everSignedIn: true as const } : {}),
      },
    ] as AgentCatalogEntry[],
  };
}

describe('pickerProviders', () => {
  it('lists a signed-out agent that was signed in, in catalog order', () => {
    const providers = pickerProviders(models, catalog(true));
    expect(providers.map((p) => [p.agentId, p.signIn])).toEqual([
      ['claude', 'signed-in'],
      ['codex', 'signed-in'],
      ['acp:gemini', 'signed-out'],
    ]);
    expect(usesProviderRail(providers)).toBe(true);
  });
  it('leaves out an agent that was never signed in', () => {
    const providers = pickerProviders(models, catalog(false));
    expect(providers).toHaveLength(2);
    expect(usesProviderRail(providers)).toBe(false);
  });
  it('excludes signed-out agents without a catalog', () => {
    expect(pickerProviders(models, undefined).map((p) => p.agentId)).toEqual([
      'codex',
      'claude',
    ]);
  });
  it('carries modelPickerChoices of the adapter', () => {
    const [first] = pickerProviders(models, catalog(true));
    expect(first!.models).toEqual(modelPickerChoices([claude]));
    expect(first!.displayName).toBe('Claude Code');
  });
});

describe('pickerProviders allow-list', () => {
  it('drops a signed-out agent whose models are not allowed', () => {
    const ids = pickerProviders(models, catalog(true), [
      claude.id,
      codex.id,
    ]).map((p) => p.agentId);
    expect(ids).toEqual(['claude', 'codex']);
  });
  it('drops an agent whose models are all excluded', () => {
    const ids = pickerProviders(models, catalog(true), [
      claude.id,
      gemini.id,
    ]).map((p) => p.agentId);
    expect(ids).toEqual(['claude', 'acp:gemini']);
  });
  it('keeps an allowed signed-out agent with no models', () => {
    const gem = pickerProviders(models, catalog(true), [gemini.id]);
    expect(gem).toHaveLength(1);
    expect(gem[0]).toMatchObject({
      agentId: 'acp:gemini',
      signIn: 'signed-out',
      models: [],
    });
  });
});

describe('signsInOnlyInTerminal', () => {
  const terminal = { id: 'login', name: 'Terminal', kind: 'terminal' } as const;
  const entry = (extra: Partial<AgentCatalogEntry>) =>
    ({
      id: 'acp:opencode',
      displayName: 'OpenCode',
      tier: 'popular',
      ...extra,
    }) as AgentCatalogEntry;
  it('is true with a login command and no agent method', () => {
    expect(
      signsInOnlyInTerminal(
        entry({
          loginCommand: 'opencode acp --login',
          signInMethods: [terminal],
        }),
      ),
    ).toBe(true);
  });
  it('is false when the agent can sign in itself', () => {
    expect(
      signsInOnlyInTerminal(
        entry({
          loginCommand: 'opencode acp --login',
          signInMethods: [terminal, { id: 'a', name: 'Agent', kind: 'agent' }],
        }),
      ),
    ).toBe(false);
  });
  it('is false when the agent takes an API key, which a button can do', () => {
    expect(
      signsInOnlyInTerminal(
        entry({
          loginCommand: 'opencode acp --login',
          signInMethods: [terminal, { id: 'k', name: 'Key', kind: 'api-key' }],
        }),
      ),
    ).toBe(false);
  });
  it('is false without a login command', () => {
    expect(signsInOnlyInTerminal(entry({ signInMethods: [terminal] }))).toBe(
      false,
    );
  });
  it('reads an api-key method through hasApiKeyMethod', () => {
    expect(
      hasApiKeyMethod(
        entry({ signInMethods: [{ id: 'k', name: 'Key', kind: 'api-key' }] }),
      ),
    ).toBe(true);
    expect(hasApiKeyMethod(entry({ signInMethods: [terminal] }))).toBe(false);
    expect(hasApiKeyMethod(undefined)).toBe(false);
  });
});

describe('reconnectMethod', () => {
  const gemini = (
    last?: string,
    methods: AgentCatalogEntry['signInMethods'] = [
      { id: 'api-key', name: 'API key', kind: 'api-key' },
      { id: 'oauth', name: 'Google', kind: 'agent' },
    ],
  ): AgentCatalogEntry =>
    ({
      id: 'acp:gemini',
      displayName: 'Gemini CLI',
      tier: 'popular',
      signInMethods: methods,
      ...(last ? { lastSignInMethod: last } : {}),
    }) as AgentCatalogEntry;
  const claude = (last?: string): AgentCatalogEntry =>
    ({
      id: 'claude',
      displayName: 'Claude Code',
      tier: 'popular',
      ...(last ? { lastSignInMethod: last } : {}),
    }) as AgentCatalogEntry;

  it('repeats a native subscription sign-in and asks for a key after an API one', () => {
    expect(reconnectMethod('claude', claude('api'))).toEqual({
      kind: 'needs-api-key',
    });
    for (const entry of [claude('subscription'), claude(), undefined])
      expect(reconnectMethod('claude', entry)).toEqual({
        kind: 'native',
        provider: 'claude',
      });
  });

  it('repeats the recorded ACP method', () => {
    expect(reconnectMethod('acp:gemini', gemini('oauth'))).toEqual({
      kind: 'acp',
      agentId: 'acp:gemini',
      methodId: 'oauth',
    });
    expect(reconnectMethod('acp:gemini', gemini('api-key'))).toEqual({
      kind: 'needs-api-key',
    });
  });

  it('falls back to the first agent method when nothing usable was recorded', () => {
    for (const last of [undefined, 'gone'])
      expect(reconnectMethod('acp:gemini', gemini(last))).toEqual({
        kind: 'acp',
        agentId: 'acp:gemini',
        methodId: 'oauth',
      });
  });

  it('re-checks after a terminal sign-in, even when an agent method exists', () => {
    const entry = {
      id: 'acp:opencode',
      displayName: 'OpenCode',
      tier: 'popular',
      lastSignInMethod: 'terminal',
      signInMethods: [{ id: 'oauth', name: 'OAuth', kind: 'agent' }],
    } as AgentCatalogEntry;
    expect(reconnectMethod('acp:opencode', entry)).toEqual({
      kind: 'acp',
      agentId: 'acp:opencode',
      methodId: undefined,
    });
    expect(
      reconnectMethod('acp:opencode', {
        id: 'acp:opencode',
        displayName: 'OpenCode',
        tier: 'popular',
        loginCommand: 'opencode acp --login',
      } as AgentCatalogEntry),
    ).toEqual({ kind: 'acp', agentId: 'acp:opencode', methodId: undefined });
  });

  it('maps a recorded terminal-kind method to a re-check', () => {
    expect(
      reconnectMethod(
        'acp:gemini',
        gemini('shell', [{ id: 'shell', name: 'Shell', kind: 'terminal' }]),
      ),
    ).toEqual({ kind: 'acp', agentId: 'acp:gemini', methodId: undefined });
  });
});
