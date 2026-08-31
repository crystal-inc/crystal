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
        tilt: 6,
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
        tilt: -4,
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

function expectThemeAwareIconoirCursor(cursor: HTMLElement | null): void {
  const glyphs = cursor?.querySelectorAll<SVGElement>('svg');
  const outline = glyphs?.[0];
  const foreground = glyphs?.[1];

  expect(glyphs).toHaveLength(2);
  for (const glyph of glyphs ?? []) {
    expect(glyph.getAttribute('width')).toBe('24');
    expect(glyph.getAttribute('height')).toBe('24');
    expect(glyph.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(glyph.getAttribute('fill')).toBe('currentColor');
    const paths = glyph.querySelectorAll(':scope > path');
    expect(paths.length).toBeGreaterThan(0);
    for (const path of paths) {
      expect(path.getAttribute('stroke')).toBe('currentColor');
    }
  }
  expect(outline?.innerHTML).toBe(foreground?.innerHTML);
  expect(outline?.style.color).toBe('');
  expect(outline?.classList.contains('text-white')).toBe(true);
  expect(outline?.classList.contains('dark:text-[#111318]')).toBe(true);
  expect(outline?.getAttribute('stroke-width')).toBe('4.5');
  expect(foreground?.style.color).toBe('');
  expect(foreground?.classList.contains('text-[#111318]')).toBe(true);
  expect(foreground?.classList.contains('dark:text-white')).toBe(true);
  expect(foreground?.getAttribute('stroke-width')).toBe('1.5');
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
  it('projects readable outlined collaborator cursors and follows viewport changes independently', () => {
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
    const layoutPress = layout?.querySelector<HTMLElement>(
      '[data-ai-flow-cursor-press]',
    );
    const contentPress = content?.querySelector<HTMLElement>(
      '[data-ai-flow-cursor-press]',
    );
    const layoutTilt = layout?.querySelector<HTMLElement>(
      '[data-ai-flow-cursor-tilt]',
    );
    const contentTilt = content?.querySelector<HTMLElement>(
      '[data-ai-flow-cursor-tilt]',
    );
    expect(layer?.classList.contains('pointer-events-none')).toBe(true);
    expect(layer?.style.left).toBe('100px');
    expect(layer?.style.top).toBe('50px');
    expect(layout?.classList.contains('pointer-events-none')).toBe(true);
    expect(content?.classList.contains('pointer-events-none')).toBe(true);
    expectThemeAwareIconoirCursor(layout ?? null);
    expectThemeAwareIconoirCursor(content ?? null);
    expect(layout?.style.transform).toBe('translate3d(120px, 180px, 0)');
    expect(content?.style.transform).toBe('translate3d(200px, 160px, 0)');
    expect(layoutTilt?.style.transform).toBe('rotate(6deg) translateY(-1px)');
    expect(contentTilt?.style.transform).toBe('rotate(-4deg) translateY(-1px)');
    expect(layoutPress?.style.transform).toBe('scale(1)');
    expect(contentPress?.style.transform).toBe('scale(0.94)');
    expect(contentPress?.classList.contains('transition-transform')).toBe(true);
    expect(
      contentPress?.classList.contains('motion-reduce:transition-none'),
    ).toBe(true);
    expect(layout?.textContent).toBe('');
    expect(content?.textContent).toBe('');
    expect(
      container.querySelector('[data-ai-flow-cursor="visual"]'),
    ).toBeNull();

    act(() => {
      useViewportStore.getState().setViewport({ x: 40, y: 10, scale: 1.5 });
    });

    expect(layout?.style.transform).toBe('translate3d(90px, 110px, 0)');
    expect(content?.style.transform).toBe('translate3d(150px, 95px, 0)');

    rerender(view({ runningTaskIds: [], presences: [] }));
    expect(
      container.querySelector('[data-ai-flow-cursor="layout"]'),
    ).toBeNull();
  });

  it('gives a released cursor a reduced-motion-safe idle instead of freezing', () => {
    useCanvasViewportSizeStore.setState({
      width: 1_000,
      height: 700,
      visible: { x: 0, y: 0, width: 1_000, height: 700 },
      reserved: { x: 0, y: 0, width: 1_000, height: 700 },
    });
    const releasedState: AiFlowDemoState = {
      runningTaskIds: ['task-1'],
      presences: [
        {
          ...runningState.presences[0]!,
          cursor: {
            point: { x: 100, y: 100 },
            phase: 'released',
            tilt: 0,
            visible: true,
          },
        },
      ],
    };
    const { container } = render(view(releasedState));

    const idle = container.querySelector<HTMLElement>(
      '[data-ai-flow-cursor-idle]',
    );

    expect(idle?.classList.contains('ai-flow-cursor-idle')).toBe(true);
    expect(idle?.classList.contains('motion-reduce:animate-none')).toBe(true);
    expect(idle?.style.animationDelay).toBe('0ms');
  });
});
