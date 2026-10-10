import type { AgentSessionSummary } from '@repo/api-contracts';
import { describe, expect, it } from 'vitest';
import { createFakeAgentSessionService, SCRIPTED_MODEL } from '../_fakeAgentSessionService';

const seed = (sessionId: string): AgentSessionSummary => ({
  sessionId,
  documentId: 'd1',
  model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
  title: null,
  lastTurn: null,
  createdAt: '2026-10-01T10:00:00.000Z',
});

describe('fake agent session service', () => {
  it('keeps a newly created session distinct from a seeded session', async () => {
    const { service } = createFakeAgentSessionService({ sessions: [seed('s1')] });
    const created = await service.createSession({ documentId: 'd1', model: SCRIPTED_MODEL });
    expect(created.sessionId).not.toBe('s1');
    expect((await service.listSessions('d1')).map((session) => session.sessionId)).toEqual([created.sessionId, 's1']);
    service.dispose();
  });

  it('avoids IDs introduced later through setSessions', async () => {
    const fake = createFakeAgentSessionService();
    const first = await fake.service.createSession({ documentId: 'd1', model: SCRIPTED_MODEL });
    fake.setSessions([seed('s2'), seed('s3'), first]);
    const created = await fake.service.createSession({ documentId: 'd1', model: SCRIPTED_MODEL });
    expect(created.sessionId).not.toBe('s2');
    expect(created.sessionId).not.toBe('s3');
    expect(new Set((await fake.service.listSessions('d1')).map((session) => session.sessionId)).size).toBe(4);
    fake.service.dispose();
  });
});
