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
  it('keeps generated session IDs distinct from initial and later seeds', async () => {
    const fake = createFakeAgentSessionService({ sessions: [seed('s1')] });
    const create = () =>
      fake.service.createSession({ documentId: 'd1', model: SCRIPTED_MODEL });
    const listIds = async () =>
      (await fake.service.listSessions('d1')).map(({ sessionId }) => sessionId);
    try {
      const first = await create();
      expect(first.sessionId).not.toBe('s1');
      expect(await listIds()).toEqual([first.sessionId, 's1']);

      fake.setSessions([seed('s3'), seed('s4'), first]);
      const next = await create();
      expect(next.sessionId).not.toBe('s3');
      expect(next.sessionId).not.toBe('s4');
      expect(new Set(await listIds()).size).toBe(4);
    } finally {
      fake.service.dispose();
    }
  });
});
