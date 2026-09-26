import { describe, expect, it } from 'vitest';
import {
  agentStepLabel,
  publishAgentStepLabel,
  whenAgentStepLabelPublished,
} from '@/features/editor/core/workspace/agentStepLabels';

describe('agent step labels', () => {
  it('returns the published label and a default otherwise', () => {
    publishAgentStepLabel('doc-1', 12, 'Agent: insert Hero');
    expect(agentStepLabel('doc-1', 12)).toBe('Agent: insert Hero');
    expect(agentStepLabel('doc-1', 13)).toBe('Agent');
    expect(agentStepLabel('doc-2', 12)).toBe('Agent');
  });

  it('tells a waiting listener the label once, when it is published for that row', () => {
    const heard: string[] = [];
    whenAgentStepLabelPublished('doc-3', 5, (label) => heard.push(label));
    publishAgentStepLabel('doc-3', 6, 'Agent: other row');
    publishAgentStepLabel('doc-4', 5, 'Agent: other document');
    expect(heard).toEqual([]);
    publishAgentStepLabel('doc-3', 5, 'Agent: insert Hero');
    publishAgentStepLabel('doc-3', 5, 'Agent: again');
    expect(heard).toEqual(['Agent: insert Hero']);
  });

  it('holds at most 10 000 labels, evicting the oldest; a republished label counts as new', () => {
    publishAgentStepLabel('doc-bound', 0, 'Agent: first');
    publishAgentStepLabel('doc-bound', 1, 'Agent: second');
    // Republishing row 0 moves it behind row 1 in eviction order.
    publishAgentStepLabel('doc-bound', 0, 'Agent: first');
    for (let row = 2; row < 10_000; row += 1)
      publishAgentStepLabel('doc-fill', row, `Agent: ${row}`);
    publishAgentStepLabel('doc-bound', 10_000, 'Agent: newest');

    expect(agentStepLabel('doc-bound', 10_000)).toBe('Agent: newest');
    expect(agentStepLabel('doc-bound', 0)).toBe('Agent: first');
    // Evicted: falls back to the default label rather than growing without bound.
    expect(agentStepLabel('doc-bound', 1)).toBe('Agent');
  });

  it('forgets a listener that unsubscribed', () => {
    const heard: string[] = [];
    const stop = whenAgentStepLabelPublished('doc-5', 1, (label) =>
      heard.push(label),
    );
    stop();
    publishAgentStepLabel('doc-5', 1, 'Agent: insert Hero');
    expect(heard).toEqual([]);
  });
});
