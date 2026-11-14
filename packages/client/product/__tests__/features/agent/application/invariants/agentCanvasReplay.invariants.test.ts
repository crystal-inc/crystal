import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import {
  AgentSessionEventSchema,
  type AgentSessionEvent,
} from '@repo/api-contracts';
import { createAgentTimelineStream } from '@/features/agent/application/agentTimelineStream';
import { logArbitrary } from '../../domain/invariants/_agentEventArbitraries';

describe('canvas stream replay invariants', () => {
  it.prop([logArbitrary, fc.nat()], { examples: [[[], 0]] })(
    'replaying any suffix preserves working canvas scopes and never adds a completed pulse',
    async (generated, cut) => {
      // Ready belongs to a connection, not to its replayable durable log.
      const log = generated.flatMap((event) => {
        const parsed = AgentSessionEventSchema.parse(event);
        return parsed.payload.kind === 'stream.ready' ? [] : [parsed];
      });
      const cursor = log.at(-1)?.seq ?? 0;
      const ready: AgentSessionEvent = {
        seq: cursor,
        turnId: null,
        sessionPath: [],
        payload: { kind: 'stream.ready' },
        createdAt: '2026-10-01T10:00:00.000Z',
      };
      let finishFirst!: () => void;
      const finish = new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
      let drainedFirst!: () => void;
      const first = new Promise<void>((resolve) => {
        drainedFirst = resolve;
      });
      let drainedSecond!: () => void;
      const second = new Promise<void>((resolve) => {
        drainedSecond = resolve;
      });
      let connections = 0;
      const stream = createAgentTimelineStream({
        sleep: async () => {},
        open: async (_since, signal) => {
          const index = connections++;
          return (async function* () {
            yield* index === 0 ? log : log.slice(cut % (log.length + 1));
            yield ready;
            if (index === 0) {
              drainedFirst();
              await finish;
            } else {
              drainedSecond();
              await new Promise<void>((resolve) => {
                if (signal.aborted) resolve();
                else
                  signal.addEventListener('abort', () => resolve(), {
                    once: true,
                  });
              });
            }
          })();
        },
      });
      try {
        await first;
        const before = stream.getSnapshot();
        finishFirst();
        await second;
        const after = stream.getSnapshot();
        expect(after.timeline).toBe(before.timeline);
        expect(after.activeCanvasTargets).toEqual(before.activeCanvasTargets);
        expect(
          (after.activeCanvasTargets ?? []).every(
            (event) => event.payload.kind === 'tool.canvas-targets',
          ),
        ).toBe(true);
        expect(after.timeline.lastSeq).toBe(cursor);
        expect(connections).toBe(2);
      } finally {
        stream.dispose();
      }
    },
  );
});
