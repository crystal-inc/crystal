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
  it('filters in place in provider order even when families are interleaved', () => {
    const catalogue = [
      'gpt-5.8-sol',
      'gpt-5.7-luna',
      'gpt-5.9-sol',
      'gpt-5.6-luna',
      'gpt-5.7-sol',
      'gpt-5.5-luna',
    ].map((id) => model(id));
    expect(ids(modelPickerChoices(catalogue))).toEqual([
      'gpt-5.8-sol',
      'gpt-5.7-luna',
      'gpt-5.9-sol',
      'gpt-5.6-luna',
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
    ).toEqual([
      'Claude Fable 5.2 (1M context)',
      'Claude Fable 5.3 (1M context)',
    ]);
    expect(catalogue.map((entry) => entry.displayName)).toEqual(
      Array(3).fill('Claude Fable (1M context)'),
    );
  });

  it('offers the newest two numeric versions of each family and learns newly discovered releases', () => {
    const catalogue = [
      'gpt-5.8-sol',
      'gpt-5.10-sol',
      'gpt-5.9-sol',
      'gpt-5.6-luna',
      'gpt-5.7-luna',
      'gpt-5.5-luna',
    ].map((id) => model(id));
    expect(ids(modelPickerChoices(catalogue))).toEqual([
      'gpt-5.10-sol',
      'gpt-5.9-sol',
      'gpt-5.6-luna',
      'gpt-5.7-luna',
    ]);
    expect(
      ids(modelPickerChoices([...catalogue, model('gpt-6.1-sol')])),
    ).toEqual(['gpt-5.10-sol', 'gpt-5.6-luna', 'gpt-5.7-luna', 'gpt-6.1-sol']);
    expect(ids(catalogue)).toEqual([
      'gpt-5.8-sol',
      'gpt-5.10-sol',
      'gpt-5.9-sol',
      'gpt-5.6-luna',
      'gpt-5.7-luna',
      'gpt-5.5-luna',
    ]);
  });

  it('reads Claude versions from runtime identity even when labels omit the version', () => {
    expect(
      ids(
        modelPickerChoices(
          [
            'claude-fable-5-1[1m]',
            'claude-fable-5-2[1m]',
            'claude-fable-5-3[1m]',
            'claude-opus-4-1',
            'claude-opus-4-5',
            'claude-3-7-sonnet',
            'claude-sonnet-4-0',
            'claude-sonnet-4-5',
          ].map((id) => model(id, { displayName: 'Claude model' })),
        ),
      ),
    ).toEqual([
      'claude-fable-5-2[1m]',
      'claude-fable-5-3[1m]',
      'claude-opus-4-1',
      'claude-opus-4-5',
      'claude-sonnet-4-0',
      'claude-sonnet-4-5',
    ]);
  });

  it('counts dated snapshots and context variants once, preserving distinct families', () => {
    expect(
      ids(
        modelPickerChoices(
          [
            'claude-opus-4-5-20251101',
            'claude-opus-4-5',
            'claude-opus-4-5[1m]',
            'claude-opus-4-1',
            'claude-opus-4-0',
            'gpt-5.9-sol',
            'gpt-5.9-sol-mini',
            'gpt-5.8-sol-mini',
            'gpt-5.7-sol-mini',
          ].map((id) => model(id)),
        ),
      ),
    ).toEqual([
      'claude-opus-4-5',
      'claude-opus-4-1',
      'gpt-5.9-sol',
      'gpt-5.9-sol-mini',
      'gpt-5.8-sol-mini',
    ]);
  });

  it('does not conflate providers, execution locations or unknown model identities', () => {
    const versions = ['gpt-5.9-sol', 'gpt-5.8-sol', 'gpt-5.7-sol'];
    const device = versions.map((id) => model(id));
    const hosted = versions.map((id) =>
      model(id, { id, executionLocation: 'crystal', deviceModel: undefined }),
    );
    const unknown = [
      model('experimental-preview'),
      model('default'),
      model('opus'),
    ];
    expect(modelPickerChoices([...device, ...hosted, ...unknown])).toEqual([
      device[0],
      device[1],
      hosted[0],
      hosted[1],
      ...unknown,
    ]);
  });

  it('supports hosted version-before-family IDs and suppresses redundant unversioned aliases', () => {
    expect(
      ids(
        modelPickerChoices([
          model('opus'),
          model('claude-opus-4-5'),
          model('claude-opus-4-1'),
          model('claude-opus-4-0'),
        ]),
      ),
    ).toEqual(['claude-opus-4-5', 'claude-opus-4-1']);
    const hosted = [
      'gemini-2.0-flash',
      'gemini-2.5-flash',
      'gemini-3.0-flash',
      'gemini-2.0-pro',
    ].map((id) =>
      model(id, { id, executionLocation: 'crystal', deviceModel: undefined }),
    );
    expect(ids(modelPickerChoices(hosted))).toEqual([
      'gemini-2.5-flash',
      'gemini-3.0-flash',
      'gemini-2.0-pro',
    ]);
  });

  it('uses a versioned display label for a provider alias and avoids duplicate aliases', () => {
    expect(
      ids(
        modelPickerChoices([
          model('opus', { displayName: 'Claude Opus 4.5' }),
          model('claude-opus-4-5'),
          model('claude-opus-4-1'),
          model('claude-opus-4-0'),
        ]),
      ),
    ).toEqual(['claude-opus-4-5', 'claude-opus-4-1']);
  });
});
