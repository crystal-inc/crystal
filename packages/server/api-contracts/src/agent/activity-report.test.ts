import { describe, expect, it } from 'vitest';
import { AgentActivityFinalResultSchema, AgentActivityReportSchema } from './activity-report';

const item = { goalKey: 'design', phaseKey: 'import', labels: ['code_to_design', 'new_dynamic_label'], status: 'blocked', revisionRefs: [0] };
describe('agent activity report contract', () => {
  it('accepts ten independent goals and bounds batches rather than the entire turn', () => {
    const report = { version: 1, batchKey: 'part-1', inputRevision: 0, coverage: 'complete', continuation: false, items: Array.from({ length: 10 }, (_, i) => ({ ...item, goalKey: `goal-${i}` })) };
    expect(AgentActivityReportSchema.parse(report).items).toHaveLength(10);
    expect(AgentActivityFinalResultSchema.safeParse({ answer: 'Done.', activity: report }).success).toBe(true);
    expect(AgentActivityReportSchema.safeParse({ ...report, items: Array.from({ length: 33 }, () => item) }).success).toBe(false);
    expect(AgentActivityReportSchema.safeParse({ ...report, items: [{ ...item, hiddenReasoning: 'secret' }] }).success).toBe(false);
  });
});
