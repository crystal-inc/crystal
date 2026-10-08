import { expect } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import type { AgentSessionEvent } from '@repo/api-contracts';
import {
  EMPTY_AGENT_CANVAS_ACTIVITY,
  projectAgentCanvasEvent,
  expireAgentCanvasActivity,
  commitAgentCanvasActivity,
  AGENT_CANVAS_COMMIT_WAIT_MS,
  AGENT_CANVAS_SETTLE_MS,
} from '@/features/agent/canvas/canvasActivity';

it.prop([
  fc.array(
    fc.record({
      operation: fc.constantFrom('create', 'edit', 'read', 'remove'),
      pageId: fc.constantFrom('page', 'other'),
      ids: fc.array(fc.string({ minLength: 1 }), { maxLength: 100 }),
      child: fc.boolean(),
    }),
    { maxLength: 80 },
  ),
])(
  'activity is bounded, page-scoped and duplicate delivery never changes it',
  (calls) => {
    const context = { nowMs: 1_000, pageId: 'page' };
    let state = { ...EMPTY_AGENT_CANVAS_ACTIVITY, ready: true };
    calls.forEach((call, index) => {
      const event: AgentSessionEvent = {
        seq: index + 1,
        turnId: 'turn',
        sessionPath: call.child ? ['child'] : [],
        createdAt: '2026-01-01',
        payload: {
          kind: 'tool.canvas-targets',
          toolCallId: `tool-${index}`,
          targets: [
            {
              operation: call.operation,
              pageId: call.pageId,
              nodeIds: call.ids,
            },
          ],
        },
      };
      state = projectAgentCanvasEvent(state, event, context);
      expect(projectAgentCanvasEvent(state, event, context)).toBe(state);
      expect(state.items.length).toBeLessThanOrEqual(16);
      for (const item of state.items) {
        expect(item.pageId).toBe('page');
        expect(item.nodeIds.length).toBeLessThanOrEqual(24);
        expect(new Set(item.nodeIds).size).toBe(item.nodeIds.length);
      }
    });
    state = projectAgentCanvasEvent(
      state,
      {
        seq: calls.length + 1,
        turnId: 'turn',
        sessionPath: [],
        createdAt: '2026-01-01',
        payload: { kind: 'turn.cancelled' },
      },
      context,
    );
    expect(expireAgentCanvasActivity(state, 10_000).items).toEqual([]);
  },
);


it.prop([fc.integer({ min: 0, max: AGENT_CANVAS_COMMIT_WAIT_MS - 1 })])(
  'a commit wait never spends its completion pulse before the head catches up', (delay) => {
    const base = { turnId: 'turn', sessionPath: [], createdAt: '2026-01-01' };
    const context = { nowMs: 0, pageId: 'page' };
    const working = projectAgentCanvasEvent({ ...EMPTY_AGENT_CANVAS_ACTIVITY, ready: true }, {
      ...base, seq: 1, payload: { kind: 'tool.canvas-targets', toolCallId: 'tool', targets: [{ operation: 'edit', pageId: 'page', nodeIds: ['node'] }] },
    }, context);
    const waiting = projectAgentCanvasEvent(working, { ...base, seq: 2, payload: { kind: 'tool.canvas-committed', toolCallId: 'tool', serverSequence: 8 } }, context);
    expect(expireAgentCanvasActivity(waiting, delay).items[0].expiresAtMs).toBeNull();
    expect(commitAgentCanvasActivity(waiting, 7, delay)).toBe(waiting);
    const committed = commitAgentCanvasActivity(waiting, 8, delay);
    expect(committed.items[0].expiresAtMs).toBe(delay + AGENT_CANVAS_SETTLE_MS);
    expect(expireAgentCanvasActivity(committed, delay + AGENT_CANVAS_SETTLE_MS - 1).items).toHaveLength(1);
    expect(expireAgentCanvasActivity(committed, delay + AGENT_CANVAS_SETTLE_MS).items).toEqual([]);
  },
);
