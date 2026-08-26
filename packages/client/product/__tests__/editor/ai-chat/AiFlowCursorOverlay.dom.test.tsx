import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AiFlowCursorOverlay } from '@/features/editor/ai-chat/AiFlowCursorOverlay';
import { AiFlowDemoPresenceProvider } from '@/features/editor/ai-chat/AiFlowDemoPresenceContext';
import type { AiFlowDemoState } from '@/features/editor/ai-chat/aiFlowDemoRun';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

const runningState: AiFlowDemoState = {
  runningTaskIds: ['task-1'],
  presences: [
    {
      taskId: 'task-1',
      subagentId: 'layout',
      label: 'Layout agent',
      color: '#2F6BFF',
      status: 'working',
      cursor: {
        point: { x: 100, y: 100 },
        phase: 'moving',
        visible: true,
      },
    },
    {
      taskId: 'task-1',
      subagentId: 'content',
      label: 'Content agent',
      color: '#8B5CF6',
      status: 'working',
      cursor: {
        point: { x: 140, y: 90 },
        phase: 'dragging',
        visible: true,
      },
    },
    {
      taskId: 'task-1',
      subagentId: 'visual',
      label: 'Visual agent',
      color: '#F97316',
      status: 'stopped',
      cursor: {
        point: { x: 200, y: 200 },
        phase: 'moving',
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

function expectFilledCursorPaths(glyph: SVGElement | null | undefined): void {
  const paths = glyph?.querySelectorAll(':scope > path');

  expect(paths?.length).toBeGreaterThan(0);
  for (const path of paths ?? []) {
    expect(path.parentElement).toBe(glyph);
    expect(glyph?.classList.contains('[&>path]:fill-current')).toBe(true);
    expect(glyph?.classList.contains('[&>path]:stroke-white')).toBe(true);
  }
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
  it('projects filled working collaborator cursors and follows viewport changes independently', () => {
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
    const layout = container.querySelector<HTMLElement>(
      '[data-ai-flow-cursor="layout"]',
    );
    const content = container.querySelector<HTMLElement>(
      '[data-ai-flow-cursor="content"]',
    );
    const layoutGlyph = layout?.querySelector<SVGElement>('svg');
    const contentGlyph = content?.querySelector<SVGElement>('svg');

    expect(layer?.classList.contains('pointer-events-none')).toBe(true);
    expect(layer?.style.left).toBe('100px');
    expect(layer?.style.top).toBe('50px');
    expect(layout?.classList.contains('pointer-events-none')).toBe(true);
    expect(content?.classList.contains('pointer-events-none')).toBe(true);
    expect(layoutGlyph?.getAttribute('width')).toBe('20');
    expect(contentGlyph?.getAttribute('height')).toBe('20');
    expect(layoutGlyph?.style.color).toBe('rgb(47, 107, 255)');
    expect(contentGlyph?.style.color).toBe('rgb(139, 92, 246)');
    expectFilledCursorPaths(layoutGlyph);
    expectFilledCursorPaths(contentGlyph);
    expect(layout?.style.transform).toBe(
      'translate3d(120px, 180px, 0) scale(1)',
    );
    expect(content?.style.transform).toBe(
      'translate3d(200px, 160px, 0) scale(0.92)',
    );
    expect(layout?.textContent).toContain('Layout agent');
    expect(content?.textContent).toContain('Content agent');
    expect(
      container.querySelector('[data-ai-flow-cursor="visual"]'),
    ).toBeNull();

    act(() => {
      useViewportStore
        .getState()
        .setViewport({ x: 40, y: 10, scale: 1.5 });
    });

    expect(layout?.style.transform).toBe(
      'translate3d(90px, 110px, 0) scale(1)',
    );
    expect(content?.style.transform).toBe(
      'translate3d(150px, 95px, 0) scale(0.92)',
    );

    rerender(view({ runningTaskIds: [], presences: [] }));
    expect(
      container.querySelector('[data-ai-flow-cursor="layout"]'),
    ).toBeNull();
  });
});
