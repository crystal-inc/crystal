import { describe, expect, it } from 'vitest';
import { collectAgentActivityNotices } from '@/features/agent/domain/agentActivityNotices';
import type { AgentChatItemView } from '@/features/agent/domain/agentChatView';

describe('agent activity notices', () => {
  it('recognizes a failed child by durable status even when its display label changes', () => {
    const child: Extract<AgentChatItemView, { kind: 'child' }> = {
      kind: 'child',
      key: 'child:c',
      label: 'Card',
      status: 'failed',
      statusLabel: 'Could not finish',
      done: true,
      childSessionId: 'c',
      frameId: null,
      brief: null,
      scoreLabel: null,
      items: [],
    };
    expect(collectAgentActivityNotices([child])).toEqual([
      {
        id: 'activity-child:child:c',
        severity: 'error',
        message: 'Card failed to complete its work.',
      },
    ]);
    expect(
      collectAgentActivityNotices([
        { ...child, status: 'completed', statusLabel: 'Failed' },
      ]),
    ).toEqual([]);
    expect(collectAgentActivityNotices([child], true)).toHaveLength(1);
    const detailed: typeof child = {
      ...child,
      items: [
        {
          kind: 'notice',
          key: 'notice:1',
          notice: {
            id: 'detail',
            severity: 'error',
            message: 'Please try again.',
          },
        },
      ],
    };
    expect(collectAgentActivityNotices([detailed], true)).toEqual([]);
  });
});
