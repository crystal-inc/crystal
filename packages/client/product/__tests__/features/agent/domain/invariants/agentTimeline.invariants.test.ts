import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvent,
  foldAgentEvents,
} from '@/features/agent/domain/agentTimeline';
import { logArbitrary } from './_agentEventArbitraries';

describe('agent timeline invariants', () => {
  it.prop([logArbitrary])('folding is idempotent per seq', (log) => {
    const once = foldAgentEvents(EMPTY_AGENT_TIMELINE, log);
    expect(foldAgentEvents(once, log)).toBe(once);
  });

  it.prop([logArbitrary, fc.nat()])(
    'a reconnect that replays a suffix changes nothing',
    (log, cut) => {
      const resumed = foldAgentEvents(
        foldAgentEvents(EMPTY_AGENT_TIMELINE, log),
        log.slice(cut % (log.length + 1)),
      );
      expect(resumed).toEqual(foldAgentEvents(EMPTY_AGENT_TIMELINE, log));
    },
  );

  it.prop([logArbitrary])('event by event equals all at once', (log) => {
    expect(log.reduce(foldAgentEvent, EMPTY_AGENT_TIMELINE)).toEqual(
      foldAgentEvents(EMPTY_AGENT_TIMELINE, log),
    );
  });

  it.prop([logArbitrary])('a tool card exists once per tool call', (log) => {
    const ids = foldAgentEvents(EMPTY_AGENT_TIMELINE, log).turns.flatMap(
      (turn) =>
        turn.items.flatMap((item) =>
          item.kind === 'tool' ? [item.toolCallId] : [],
        ),
    );
    expect(new Set(ids).size).toBe(ids.length);
  });
});
