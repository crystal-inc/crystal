import type {
  AgentCatalog,
  AgentCatalogEntry,
  AgentModelSummary,
} from '@repo/api-contracts';
import { describe, expect, it } from 'vitest';
import {
  pickerProviders,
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
  it('is false without a login command', () => {
    expect(signsInOnlyInTerminal(entry({ signInMethods: [terminal] }))).toBe(
      false,
    );
  });
});
