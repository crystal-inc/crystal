import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import type { AgentTimelineEvent as AgentSessionEvent } from '@/features/agent/domain/agentTimeline';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvents,
} from '@/features/agent/domain/agentTimeline';

it.prop([fc.array(fc.integer({ min: 0, max: 10 }), { maxLength: 30 })])(
  'publication keeps one latest UI item per identity and replay adds nothing',
  (ids) => {
    const events: AgentSessionEvent[] = ids.map((id, index) => ({
      seq: index + 1,
      turnId: 'one',
      sessionPath: [],
      createdAt: '2026-11-05T00:00:00Z',
      payload: {
        kind: 'artifact.available',
        toolCallId: `tool-${index}`,
        artifact: {
          kind: 'ui',
          component: 'action-card',
          id: `ui:${id}`,
          title: `Version ${index}`,
          action: { type: 'open-browser', url: 'https://example.com' },
          references: [],
        },
      },
    }));
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, events);
    const components =
      timeline.turns[0]?.items.filter((item) => item.kind === 'ui') ?? [];
    expect(components).toHaveLength(new Set(ids).size);
    for (const component of components) {
      const id = Number(component.artifact.id.slice(3));
      expect(component.artifact.title).toBe(`Version ${ids.lastIndexOf(id)}`);
    }
    expect(foldAgentEvents(timeline, events)).toBe(timeline);
  },
);
