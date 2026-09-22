import { describe, expect, it } from 'vitest';
import { RunStartPolicySchema } from '@repo/api-contracts';
import {
  designRunDraftRequirements,
  resolveDesignRunDraft,
} from '@/features/design-agent/ui/designRunComposer';
import { EMPTY_DESIGN_RUN_DRAFT } from '@/features/design-agent/ui/designRunDraft';
import type { DesignRunStartOptionsV2 } from '@/features/design-agent/ui/types';
import { digest } from './_eventFixtures';

const options: DesignRunStartOptionsV2 = {
  policy: {
    schemaVersion: 1,
    policyVersion: 1,
    policyHash: digest('1'),
    policyDefaultsHash: digest('2'),
    budget: {
      wallClockMs: 60_000,
      providerAttempts: 3,
      generatedCandidates: 1,
      outputBytes: 1_000_000,
    },
    autonomyOptions: ['SUGGEST', 'DRAFT', 'DELEGATED_SCOPED'],
    latencyOptions: ['INTERACTIVE', 'QUALITY'],
    diversityOptions: ['NONE', 'MEDIUM'],
    explanationOptions: ['BASIC', 'EXPANDED'],
    recommendedPreferences: {
      autonomy: 'DRAFT',
      latencyPriority: 'INTERACTIVE',
      requestedDiversity: 'NONE',
      explanationDepth: 'BASIC',
    },
    maxEvidenceCount: 3,
  },
  destinations: [
    {
      optionId: 'existing',
      label: 'Existing artwork',
      destination: { kind: 'EXISTING_ARTBOARD', artboardId: 'artboard-1' },
    },
    {
      optionId: 'new',
      label: 'New artboard',
      destination: { kind: 'NEW_ARTBOARD', parentId: null },
    },
  ],
};

describe('Document request preferences', () => {
  it('uses server-recommended preferences and an actual new-artboard destination instead of the first existing root', () => {
    expect(resolveDesignRunDraft(EMPTY_DESIGN_RUN_DRAFT, options)).toEqual({
      prompt: '',
      destinationId: 'new',
      autonomy: 'DRAFT',
      latencyPriority: 'INTERACTIVE',
      requestedDiversity: 'NONE',
      explanationDepth: 'BASIC',
    });
  });
  it('preserves explicit choices and requires correction if a saved choice is no longer permitted', () => {
    const saved = {
      ...EMPTY_DESIGN_RUN_DRAFT,
      autonomy: 'DELEGATED_SCOPED',
      destinationId: 'existing',
    };
    const changed: DesignRunStartOptionsV2 = {
      ...options,
      policy: { ...options.policy, autonomyOptions: ['DRAFT'] },
    };
    const draft = resolveDesignRunDraft(saved, changed);
    expect(draft.autonomy).toBe('DELEGATED_SCOPED');
    expect(draft.destinationId).toBe('existing');
    expect(designRunDraftRequirements(draft, changed)).toEqual(['Autonomy']);
  });
  it('does not silently grant delegated authority when it is the only published option', () => {
    const changed: DesignRunStartOptionsV2 = {
      ...options,
      policy: {
        ...options.policy,
        recommendedPreferences: undefined,
        autonomyOptions: ['DELEGATED_SCOPED'],
      },
    };
    expect(
      resolveDesignRunDraft(EMPTY_DESIGN_RUN_DRAFT, changed).autonomy,
    ).toBe('');
  });
  it('does not invent preferences or destinations without a published policy', () => {
    expect(resolveDesignRunDraft(EMPTY_DESIGN_RUN_DRAFT, null)).toBe(
      EMPTY_DESIGN_RUN_DRAFT,
    );
  });
  it('rejects a server recommendation outside its advertised policy range', () => {
    expect(
      RunStartPolicySchema.safeParse({
        ...options.policy,
        autonomyOptions: ['SUGGEST'],
      }).success,
    ).toBe(false);
  });
});
