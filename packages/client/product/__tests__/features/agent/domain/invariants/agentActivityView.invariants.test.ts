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
    'reconnect chunks preserve work groups and current activity',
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
    'work and final answer partition every item in original order without duplication',
    (log) => {
      const turns = buildAgentChatView({
        timeline: foldAgentEvents(EMPTY_AGENT_TIMELINE, log),
        pending: [],
      });
      for (const turn of turns) {
        const activity = buildAgentActivityView(turn);
        const work = activity.work.flatMap<(typeof turn.items)[number]>(
          (block) => (block.kind === 'activity-group' ? block.items : [block]),
        );
        expect(work).toEqual(
          turn.items.filter((item) => item !== activity.finalMessage),
        );
        expect(new Set(work.map((item) => item.key)).size).toBe(work.length);
        if (activity.finalMessage) {
          expect(turn.phase).toBe('completed');
          expect(activity.finalMessage).toBe(
            turn.items.findLast((item) => item.kind === 'text'),
          );
          expect(work).not.toContain(activity.finalMessage);
        }
      }
    },
  );
});
