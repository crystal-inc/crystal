import type { AgentModelSummary } from '@repo/api-contracts';
import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { modelPickerChoices } from '@/features/ai-agent/domain/modelPickerChoices';

it.prop([fc.uniqueArray(fc.integer({ min: 0, max: 1000 }))])(
  'retains the two newest numeric releases in catalogue order and is idempotent',
  (versions) => {
    const catalogue: AgentModelSummary[] = versions.map((version) => ({
      id: `gpt-5.${version}-sol`,
      displayName: `GPT-5.${version} Sol`,
      executionLocation: 'crystal',
      availability: 'available',
    }));
    const newest = versions.toSorted((left, right) => right - left).slice(0, 2);
    const expected = catalogue.filter((_, index) =>
      newest.includes(versions[index]!),
    );
    const choices = modelPickerChoices(catalogue);
    expect(choices).toEqual(expected);
    expect(modelPickerChoices(choices)).toEqual(choices);
    expect(catalogue.map((entry) => entry.id)).toEqual(
      versions.map((version) => `gpt-5.${version}-sol`),
    );
  },
);
