import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { buildAgentActivityView } from '@/features/agent/domain/agentActivityView';
import { buildAgentChatView } from '@/features/agent/domain/agentChatView';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvents,
} from '@/features/agent/domain/agentTimeline';
import { logArbitrary } from './_agentEventArbitraries';

describe('agent activity invariants', () => {
  it.prop([logArbitrary, fc.nat()])(
    'reconnect chunks preserve history and current activity',
    (log, cut) => {
      const split = cut % (log.length + 1);
      const live = foldAgentEvents(
        foldAgentEvents(EMPTY_AGENT_TIMELINE, log.slice(0, split)),
        log.slice(split),
      );
      const replay = foldAgentEvents(EMPTY_AGENT_TIMELINE, log);
      const activities = (timeline: typeof live) =>
        buildAgentChatView({ timeline, pending: [] }).map(
          buildAgentActivityView,
        );
      expect(activities(live)).toEqual(activities(replay));
    },
  );

  it.prop([logArbitrary])(
    'history and live messages partition message items without duplicate keys or a current generic row',
    (log) => {
      const turns = buildAgentChatView({
        timeline: foldAgentEvents(EMPTY_AGENT_TIMELINE, log),
        pending: [],
      });
      for (const turn of turns) {
        const activity = buildAgentActivityView(turn);
        expect(new Set(activity.history.map((item) => item.key)).size).toBe(
          activity.history.length,
        );
        const visible = new Set(activity.messages.map((item) => item.key));
        expect(activity.history.every((item) => !visible.has(item.key))).toBe(
          true,
        );
        for (const item of turn.items) {
          if (item.kind !== 'text' && item.kind !== 'user-message') continue;
          const archived = activity.history.filter(
            (entry) => entry.key === item.key,
          ).length;
          expect(archived + Number(visible.has(item.key))).toBe(1);
        }
        expect(
          activity.history.some(
            (item) =>
              item.kind === 'status' && item.key === activity.current?.key,
          ),
        ).toBe(false);
      }
    },
  );
});
