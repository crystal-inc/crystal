import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AiFlowCursorOverlay } from '@/features/editor/ai-chat/AiFlowCursorOverlay';
import { AiFlowDemoPresenceProvider } from '@/features/editor/ai-chat/AiFlowDemoPresenceContext';
import type { AiFlowDemoState } from '@/features/editor/ai-chat/aiFlowDemoRun';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

const runningState: AiFlowDemoState = {
  runs: [
    {
      taskId: 'task-1',
      color: '#ef4444',
      cursor: {
        point: { x: 100, y: 100 },
        phase: 'dragging',
        visible: true,
      },
    },
  ],
};

function view(state: AiFlowDemoState) {
  return (
    <AiFlowDemoPresenceProvider state={state}>
      <AiFlowCursorOverlay />
    </AiFlowDemoPresenceProvider>
  );
}

afterEach(() => {
  cleanup();
  useViewportStore.getState().resetViewport();
  useCanvasViewportSizeStore.setState({
    width: 0,
    height: 0,
    visible: { x: 0, y: 0, width: 0, height: 0 },
    reserved: { x: 0, y: 0, width: 0, height: 0 },
  });
});

describe('AiFlowCursorOverlay', () => {
  it('projects a task cursor with its color and follows viewport changes', () => {
    useCanvasViewportSizeStore.setState({
      width: 1_000,
      height: 700,
      visible: { x: 100, y: 50, width: 800, height: 600 },
      reserved: { x: 0, y: 50, width: 900, height: 600 },
    });
    useViewportStore.getState().setViewport({ x: 20, y: 30, scale: 2 });
    const { container, rerender } = render(view(runningState));

    const layer = container.querySelector<HTMLElement>(
      '[data-ai-flow-cursor-layer]',
    );
    const cursor = container.querySelector<SVGElement>(
      '[data-ai-flow-cursor="task-1"]',
    );

    expect(layer?.classList.contains('pointer-events-none')).toBe(true);
    expect(layer?.style.left).toBe('100px');
    expect(layer?.style.top).toBe('50px');
    expect(cursor?.style.color).toBe('rgb(239, 68, 68)');
    expect(cursor?.style.transform).toBe(
      'translate3d(120px, 180px, 0) scale(0.92)',
    );

    act(() => {
      useViewportStore
        .getState()
        .setViewport({ x: 40, y: 10, scale: 1.5 });
    });

    expect(cursor?.style.transform).toBe(
      'translate3d(90px, 110px, 0) scale(0.92)',
    );

    rerender(view({ runs: [] }));
    expect(
      container.querySelector('[data-ai-flow-cursor="task-1"]'),
    ).toBeNull();
  });
});
