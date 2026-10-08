import { describe, expect, it } from 'vitest';
import type {
  AgentSessionEvent,
  AgentSessionEventPayload,
} from '@repo/api-contracts';
import {
  EMPTY_AGENT_CANVAS_ACTIVITY,
  projectAgentCanvasEvent,
  expireAgentCanvasActivity,
  commitAgentCanvasActivity,
} from '@/features/agent/canvas/canvasActivity';

const nowMs = Date.parse('2026-10-08T17:30:00Z');
const context = { nowMs, pageId: 'page' };
const live = { ...EMPTY_AGENT_CANVAS_ACTIVITY, ready: true };
const event = (
  seq: number,
  payload: AgentSessionEventPayload,
  path: string[] = [],
  at = nowMs,
): AgentSessionEvent => ({
  seq,
  turnId: 'turn',
  sessionPath: path,
  createdAt: new Date(at).toISOString(),
  payload,
});
const targets = (
  nodeIds = ['hero'],
  operation: 'create' | 'edit' | 'read' | 'remove' = 'edit',
): AgentSessionEventPayload => ({
  kind: 'tool.canvas-targets',
  toolCallId: 'tool',
  targets: [{ operation, pageId: 'page', nodeIds }],
});
const completed: AgentSessionEventPayload = {
  kind: 'tool.completed',
  toolCallId: 'tool',
  name: 'edit',
  subject: null,
  count: 1,
  changedIds: ['hero'],
  createdIds: ['new-card'],
  serverSequence: 8,
  lint: null,
};

describe('tool-driven canvas activity', () => {
  it('replays private working scopes but never completed pulses before the stream is ready', () => {
    const replay = projectAgentCanvasEvent(
      EMPTY_AGENT_CANVAS_ACTIVITY,
      event(1, targets(), [], nowMs - 60_000),
      context,
    );
    expect(replay.ready).toBe(false);
    const ended = projectAgentCanvasEvent(replay, event(2, completed), context);
    const ready = projectAgentCanvasEvent(
      ended,
      event(2, { kind: 'stream.ready' }),
      context,
    );
    expect(ready.ready).toBe(true);
    expect(ready.items).toEqual([]);
  });

  it('starts only validated current-page targets and tolerates server/client clock differences', () => {
    const state = projectAgentCanvasEvent(
      live,
      event(1, targets(), [], nowMs - 60_000),
      context,
    );
    expect(state.items).toMatchObject([
      { operation: 'edit', nodeIds: ['hero'], phase: 'working' },
    ]);
    expect(projectAgentCanvasEvent(state, event(1, targets()), context)).toBe(
      state,
    );
    expect(
      projectAgentCanvasEvent(
        EMPTY_AGENT_CANVAS_ACTIVITY,
        event(1, targets()),
        { ...context, pageId: 'other' },
      ).items,
    ).toEqual([]);
  });

  it('reveals actual created layers and keeps completion visible after the turn finishes', () => {
    const started = projectAgentCanvasEvent(
      live,
      event(1, targets([], 'create')),
      context,
    );
    const settled = projectAgentCanvasEvent(
      started,
      event(2, completed, [], nowMs - 86_400_000),
      context,
    );
    expect(settled.items).toMatchObject([
      { nodeIds: ['new-card'], phase: 'awaiting-commit', serverSequence: 8 },
    ]);
    expect(settled.items[0].expiresAtMs).toBeNull();
    const finished = projectAgentCanvasEvent(
      settled,
      event(3, { kind: 'turn.completed' }),
      context,
    );
    expect(finished.items).toEqual(settled.items);
    expect(expireAgentCanvasActivity(commitAgentCanvasActivity(finished, 8, nowMs + 3_000), nowMs + 5_000).items).toEqual(
      [],
    );
  });

  it('clears root and nested work on cancellation, including tools without a failed event', () => {
    let state = projectAgentCanvasEvent(live, event(1, targets()), context);
    state = projectAgentCanvasEvent(
      state,
      event(2, targets(['child-frame']), ['child']),
      context,
    );
    expect(state.items).toHaveLength(2);
    state = projectAgentCanvasEvent(
      state,
      event(3, { kind: 'turn.cancelled' }, ['child']),
      context,
    );
    expect(state.items).toMatchObject([{ nodeIds: ['hero'] }]);
    expect(
      projectAgentCanvasEvent(
        state,
        event(4, { kind: 'turn.cancelled' }),
        context,
      ).items,
    ).toEqual([]);
  });

  it('settles an accepted frame write before spawning finishes and does not pulse twice', () => {
    const started = projectAgentCanvasEvent(
      live,
      event(1, targets(['frame'], 'create')),
      context,
    );
    const written = projectAgentCanvasEvent(
      started,
      event(2, {
        kind: 'tool.canvas-committed',
        toolCallId: 'tool',
        serverSequence: 8,
        createdIds: ['frame'],
      }),
      context,
    );
    expect(written.items[0].phase).toBe('awaiting-commit');
    const completedLater = projectAgentCanvasEvent(
      written,
      event(3, completed),
      { ...context, nowMs: nowMs + 500 },
    );
    expect(completedLater.items[0].expiresAtMs).toBe(
      written.items[0].expiresAtMs,
    );
  });

  it('ends the specific tool on failure without marking other concurrent work as complete', () => {
    let state = projectAgentCanvasEvent(live, event(1, targets()), context);
    state = projectAgentCanvasEvent(
      state,
      event(2, targets(['child']), ['child']),
      context,
    );
    state = projectAgentCanvasEvent(
      state,
      event(3, {
        kind: 'tool.failed',
        toolCallId: 'tool',
        name: 'edit',
        code: 'tool-failed',
      }),
      context,
    );
    expect(state.items.map((item) => item.phase)).toEqual(['error', 'working']);
    expect(expireAgentCanvasActivity(state, nowMs + 5_000).items).toMatchObject(
      [{ phase: 'working', nodeIds: ['child'] }],
    );
  });

  it('bounds transient effects and deduplicates ids without changing the document', () => {
    const state = projectAgentCanvasEvent(
      EMPTY_AGENT_CANVAS_ACTIVITY,
      event(
        1,
        targets(Array.from({ length: 100 }, (_, n) => `node-${n % 50}`)),
      ),
      context,
    );
    expect(state.items[0].nodeIds.length).toBeLessThanOrEqual(24);
    expect(new Set(state.items[0].nodeIds).size).toBe(
      state.items[0].nodeIds.length,
    );
  });
});
