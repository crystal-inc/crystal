import type { AgentModelSummary } from '@repo/api-contracts';
import { describe, expect, it } from 'vitest';
import { modelPickerChoices } from '@/features/ai-agent/domain/modelPickerChoices';

function model(
  runtimeModelId: string,
  extra: Partial<AgentModelSummary> = {},
): AgentModelSummary {
  const adapterId = runtimeModelId.startsWith('gpt-')
    ? 'codex-cli'
    : 'claude-code-cli';
  return {
    id: `device:${adapterId}:${runtimeModelId}`,
    displayName: runtimeModelId,
    availability: 'available',
    executionLocation: 'device',
    deviceModel: {
      adapterId,
      runtimeModelId,
      capabilities: {
        streaming: true,
        tools: true,
        structuredOutput: true,
        vision: true,
      },
    },
    ...extra,
  };
}

const ids = (models: readonly AgentModelSummary[]) =>
  models.map((entry) => entry.deviceModel?.runtimeModelId ?? entry.id);

describe('modelPickerChoices', () => {
  it('offers one current release per approved family across all three providers', () => {
    const device = [
      'claude-fable-5-1',
      'claude-fable-5-2',
      'claude-opus-5',
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
      'default',
      'gpt-5.6-sol',
      'gpt-6-astra',
      'gpt-6.1-sol',
      'gpt-6.1-terra',
      'gpt-6-luna',
      'gpt-5.4-mini',
    ].map((id) => model(id));
    const hosted = [
      'gemini-4-carbon',
      'gemini-4-argon',
      'gemini-3.8-flash',
      'gemini-3.5-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-pro-preview',
    ].map((id) =>
      model(id, {
        id: `crystal:google-vertex:${id}`,
        executionLocation: 'crystal',
        deviceModel: undefined,
      }),
    );
    expect(ids(modelPickerChoices([...device, ...hosted]))).toEqual([
      'claude-fable-5-2',
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'gpt-6-astra',
      'gpt-6.1-sol',
      'gpt-6.1-terra',
      'crystal:google-vertex:gemini-4-carbon',
      'crystal:google-vertex:gemini-4-argon',
      'crystal:google-vertex:gemini-3.8-flash',
    ]);
  });

  it('offers the newest available release even when it predates the preferred lineup', () => {
    const catalogue = [
      model('claude-fable-5-2', { availability: 'unavailable' }),
      model('claude-fable-5-1'),
      model('claude-opus-5-5'),
      model('claude-sonnet-5-5'),
      model('claude-haiku-5-5'),
      model('gpt-5.6-sol'),
      model('gpt-6-luna'),
      model('gemini-3.5-flash', {
        id: 'crystal:google-vertex:gemini-3.5-flash',
        executionLocation: 'crystal',
        deviceModel: undefined,
      }),
    ];
    expect(ids(modelPickerChoices(catalogue))).toEqual([
      'claude-fable-5-1',
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'gpt-5.6-sol',
      'crystal:google-vertex:gemini-3.5-flash',
    ]);
  });

  it('filters in place in provider order even when families are interleaved', () => {
    const catalogue = [
      'gpt-6.2-sol',
      'gpt-6-luna',
      'gpt-6.3-sol',
      'gpt-6.1-terra',
      'gpt-6.1-sol',
      'gpt-6.2-terra',
    ].map((id) => model(id));
    expect(ids(modelPickerChoices(catalogue))).toEqual([
      'gpt-6.3-sol',
      'gpt-6.2-terra',
    ]);
  });

  it('distinguishes release choices when provider labels omit the version without changing the catalogue', () => {
    const catalogue = [
      'claude-fable-5-1[1m]',
      'claude-fable-5-2[1m]',
      'claude-fable-5-3[1m]',
    ].map((id) => model(id, { displayName: 'Claude Fable (1M context)' }));
    expect(
      modelPickerChoices(catalogue).map((entry) => entry.displayName),
    ).toEqual(['Claude Fable 5.3 (1M context)']);
    expect(catalogue.map((entry) => entry.displayName)).toEqual(
      Array(3).fill('Claude Fable (1M context)'),
    );
  });

  it('compares versions numerically and replaces a choice when a newer release is discovered', () => {
    const versions = ['gpt-6.8-sol', 'gpt-6.10-sol', 'gpt-6.9-sol'];
    const catalogue = versions.map((id) => model(id));
    expect(ids(modelPickerChoices(catalogue))).toEqual(['gpt-6.10-sol']);
    expect(ids(modelPickerChoices([...catalogue, model('gpt-7-sol')]))).toEqual(
      ['gpt-7-sol'],
    );
    expect(ids(catalogue)).toEqual(versions);
  });

  it('reads Claude versions from runtime identity even when labels omit the version', () => {
    expect(
      ids(
        modelPickerChoices(
          [
            'claude-fable-5-1[1m]',
            'claude-fable-5-2[1m]',
            'claude-fable-5-3[1m]',
            'claude-opus-5',
            'claude-opus-5-5',
            'claude-3-7-sonnet',
            'claude-sonnet-4-0',
            'claude-sonnet-5-5',
          ].map((id) => model(id, { displayName: 'Claude model' })),
        ),
      ),
    ).toEqual(['claude-fable-5-3[1m]', 'claude-opus-5-5', 'claude-sonnet-5-5']);
  });

  it('counts dated snapshots and context variants once, preserving distinct families', () => {
    expect(
      ids(
        modelPickerChoices(
          [
            'claude-opus-5-5-20261101',
            'claude-opus-5-5',
            'claude-opus-5-5[1m]',
            'claude-opus-5',
            'gpt-6.1-sol',
            'gpt-6.1-sol-mini',
          ].map((id) => model(id)),
        ),
      ),
    ).toEqual(['claude-opus-5-5', 'gpt-6.1-sol']);
  });

  it('keeps unmanaged models separate from the production provider policy', () => {
    const versions = ['gpt-6.2-sol', 'gpt-6.1-sol'];
    const device = versions.map((id) => model(id));
    const hosted = versions.map((id) =>
      model(id, { id, executionLocation: 'crystal', deviceModel: undefined }),
    );
    const fixture = model('scripted', {
      id: 'crystal:scripted',
      executionLocation: 'crystal',
      deviceModel: undefined,
    });
    expect(modelPickerChoices([...device, ...hosted, fixture])).toEqual([
      device[0],
      hosted[0],
      fixture,
    ]);
  });

  it('supports hosted version-before-family IDs and suppresses redundant unversioned aliases', () => {
    expect(
      ids(
        modelPickerChoices([
          model('opus'),
          model('claude-opus-5-5'),
          model('claude-opus-5'),
        ]),
      ),
    ).toEqual(['claude-opus-5-5']);
    const hosted = [
      'gemini-3.5-flash',
      'gemini-3.8-flash',
      'gemini-4.0-flash',
      'gemini-3.1-pro-preview',
    ].map((id) =>
      model(id, {
        id: `crystal:google-vertex:${id}`,
        executionLocation: 'crystal',
        deviceModel: undefined,
      }),
    );
    expect(ids(modelPickerChoices(hosted))).toEqual([
      'crystal:google-vertex:gemini-4.0-flash',
    ]);
  });

  it('uses a versioned display label for a provider alias and avoids duplicate aliases', () => {
    expect(
      ids(
        modelPickerChoices([
          model('opus', { displayName: 'Claude Opus 5.5' }),
          model('claude-opus-5-5'),
          model('fable', { displayName: 'Claude Fable 5.1' }),
          model('sonnet'),
          model('sonnet[1m]'),
        ]),
      ),
    ).toEqual(['claude-opus-5-5', 'fable', 'sonnet']);
  });

  it('prefers the plain alias over its context variant when both labels carry the release', () => {
    expect(
      ids(
        modelPickerChoices([
          model('sonnet[1m]', {
            displayName: 'Claude Sonnet 5.5 (1M context)',
          }),
          model('sonnet', { displayName: 'Claude Sonnet 5.5' }),
        ]),
      ),
    ).toEqual(['sonnet']);
  });

  it("keeps each ACP agent's models apart when they share a family", () => {
    const acp = (id: string, displayName: string): AgentModelSummary => ({
      id,
      displayName,
      availability: 'available',
      executionLocation: 'device',
    });
    const models = [
      acp(
        'device:acp:opencode:anthropic/claude-sonnet-4-5',
        'Claude Sonnet 4.5',
      ),
      acp('device:acp:cline:claude-sonnet-4', 'Claude Sonnet 4'),
    ];
    expect(modelPickerChoices(models).map((entry) => entry.id)).toEqual(
      models.map((entry) => entry.id),
    );
  });
});
