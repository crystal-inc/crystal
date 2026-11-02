import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { AgentTimelineRegistry } from '@/features/agent/application/agentTimelineRegistry';
import { EMPTY_AGENT_TIMELINE_SNAPSHOT } from '@/features/agent/application/agentTimelineStream';
import { createAgentCanvasRuntime } from '@/features/agent/canvas/agentCanvasRuntime';
import { useCanvasActivitySessions } from '@/features/agent/hooks/useCanvasActivitySessions';

afterEach(cleanup);

it('keeps a stopped session until its activity owner reports drained', () => {
  const { result, rerender } = renderHook(
    ({ running }) =>
      useCanvasActivitySessions([{ id: 'session', running }], null),
    { initialProps: { running: true } },
  );
  act(() => result.current.onActivityChange('session', true));
  rerender({ running: false });
  expect(result.current.sessionIds).toEqual(['session']);
  act(() => result.current.onActivityChange('session', false));
  expect(result.current.sessionIds).toEqual([]);
});

it('deduplicates running/selected sessions and retains a selected idle session', () => {
  const { result, rerender } = renderHook(
    ({ selected }) =>
      useCanvasActivitySessions(
        [
          { id: 'session', running: true },
          { id: 'idle', running: false },
        ],
        selected,
      ),
    { initialProps: { selected: 'session' } },
  );
  expect(result.current.sessionIds).toEqual(['session']);
  rerender({ selected: 'idle' });
  expect(result.current.sessionIds).toEqual(['session', 'idle']);
});

it.each(['closed', 'reconnecting'] as const)(
  'session presence drains for a closed late subscriber but survives %s',
  (connection) => {
    const listeners = new Set<() => void>();
    const snapshot = {
      ...EMPTY_AGENT_TIMELINE_SNAPSHOT,
      connection,
      timeline: { lastSeq: 5, turns: [] },
      activeCanvasTargets: [
        {
          seq: 5,
          turnId: 'turn',
          sessionPath: [],
          createdAt: '2026-01-01',
          payload: {
            kind: 'tool.canvas-targets' as const,
            toolCallId: 'tool',
            targets: [
              { operation: 'edit' as const, pageId: 'page', nodeIds: ['hero'] },
            ],
          },
        },
      ],
    };
    const timelines: AgentTimelineRegistry = {
      retryConnection: () => undefined,
      getSnapshot: () => snapshot,
      subscribe: (_sessionId, listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      subscribeEvents: () => () => {},
      notePending: () => {},
      dispose: () => {},
      observe: () => () => {},
      reset: () => {},
      getRevision: () => '',
      subscribeRevision: () => () => {},
    };
    const runtime = createAgentCanvasRuntime({
      timelines,
      sessionId: 'session',
      pageId: 'page',
    });
    const { result, rerender } = renderHook(
      ({ running }) =>
        useCanvasActivitySessions([{ id: 'session', running }], null),
      { initialProps: { running: true } },
    );
    let release: (() => void) | undefined;
    act(() => {
      release = runtime.subscribe(() =>
        result.current.onActivityChange('session', runtime.hasActivity()),
      );
      result.current.onActivityChange('session', runtime.hasActivity());
    });
    rerender({ running: false });
    expect(result.current.sessionIds).toEqual(
      connection === 'closed' ? [] : ['session'],
    );
    act(() => {
      release?.();
    });
    expect(listeners.size).toBe(0);
  },
);
