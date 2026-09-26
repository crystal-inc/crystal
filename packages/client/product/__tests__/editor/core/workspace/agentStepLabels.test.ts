import { describe, expect, it } from 'vitest';
import {
  agentStepLabel,
  publishAgentStepLabel,
} from '@/features/editor/core/workspace/agentStepLabels';

describe('agent step labels', () => {
  it('returns the published label and a default otherwise', () => {
    publishAgentStepLabel('doc-1', 12, 'Agent: insert Hero');
    expect(agentStepLabel('doc-1', 12)).toBe('Agent: insert Hero');
    expect(agentStepLabel('doc-1', 13)).toBe('Agent');
    expect(agentStepLabel('doc-2', 12)).toBe('Agent');
  });
});
