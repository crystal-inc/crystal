import { expect, it, vi } from 'vitest';
import { bindPreviewViewportInput } from '@/shared/file-preview/previewViewportInput';

function setup() {
  const element = document.createElement('div');
  element.style.lineHeight = '20px';
  document.body.append(element);
  element.getBoundingClientRect = () => new DOMRect(10, 20, 300, 200);
  const actions = { scrollBy: vi.fn(), zoomBy: vi.fn() };
  const dispose = bindPreviewViewportInput(element, actions);
  return {
    element,
    actions,
    cleanup: () => {
      dispose();
      element.remove();
    },
  };
}
function gesture(type: string, scale: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    scale: { value: scale },
    clientX: { value: 160 },
    clientY: { value: 120 },
  });
  return event;
}

it('treats ordinary two-axis trackpad and mouse-wheel input as scrolling', () => {
  const { element, actions, cleanup } = setup();
  try {
    const event = new WheelEvent('wheel', {
      deltaX: 12,
      deltaY: 30,
      cancelable: true,
    });
    element.dispatchEvent(event);
    expect(actions.scrollBy).toHaveBeenCalledWith(12, 30);
    expect(actions.zoomBy).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  } finally {
    cleanup();
  }
});

it('supports Shift-wheel horizontally and normalizes mouse line units', () => {
  const { element, actions, cleanup } = setup();
  try {
    element.dispatchEvent(
      new WheelEvent('wheel', { deltaY: 2, deltaMode: 1, shiftKey: true }),
    );
    expect(actions.scrollBy).toHaveBeenCalledWith(40, 0);
    expect(actions.zoomBy).not.toHaveBeenCalled();
  } finally {
    cleanup();
  }
});

it('normalizes page units separately for each viewport axis', () => {
  const { element, actions, cleanup } = setup();
  try {
    element.dispatchEvent(
      new WheelEvent('wheel', { deltaX: 1, deltaY: 1, deltaMode: 2 }),
    );
    expect(actions.scrollBy).toHaveBeenCalledWith(300, 200);
  } finally {
    cleanup();
  }
});

it('reserves Ctrl-wheel and standard trackpad pinch for zoom at the pointer', () => {
  const { element, actions, cleanup } = setup();
  try {
    element.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -346.5735903,
        ctrlKey: true,
        clientX: 160,
        clientY: 120,
      }),
    );
    expect(actions.zoomBy.mock.calls[0]![0]).toBeCloseTo(2);
    expect(actions.zoomBy.mock.calls[0]![1]).toEqual({ x: 0, y: 0 });
    expect(actions.scrollBy).not.toHaveBeenCalled();
  } finally {
    cleanup();
  }
});

it('uses incremental WebKit pinch scale and avoids duplicate wheel zoom during that gesture', () => {
  const { element, actions, cleanup } = setup();
  try {
    element.dispatchEvent(gesture('gesturestart', 1));
    element.dispatchEvent(gesture('gesturechange', 2));
    element.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -100, ctrlKey: true }),
    );
    element.dispatchEvent(gesture('gesturechange', 3));
    expect(actions.zoomBy.mock.calls).toEqual([
      [2, { x: 0, y: 0 }],
      [1.5, { x: 0, y: 0 }],
    ]);
    element.dispatchEvent(gesture('gestureend', 3));
    element.dispatchEvent(new WheelEvent('wheel', { deltaY: 25 }));
    expect(actions.scrollBy).toHaveBeenCalledWith(0, 25);
  } finally {
    cleanup();
  }
});

it('retires all wheel and gesture listeners when the viewport closes', () => {
  const { element, actions, cleanup } = setup();
  cleanup();
  const event = new WheelEvent('wheel', { deltaY: 20, cancelable: true });
  element.dispatchEvent(event);
  element.dispatchEvent(gesture('gesturestart', 1));
  element.dispatchEvent(gesture('gesturechange', 2));
  expect(actions.scrollBy).not.toHaveBeenCalled();
  expect(actions.zoomBy).not.toHaveBeenCalled();
  expect(event.defaultPrevented).toBe(false);
});

it('keeps native document scrolling and handles zoom before nested viewers', () => {
  const viewport = document.createElement('div');
  const content = document.createElement('div');
  viewport.append(content);
  document.body.append(viewport);
  const zoomBy = vi.fn();
  const innerWheel = vi.fn();
  content.addEventListener('wheel', innerWheel);
  const dispose = bindPreviewViewportInput(viewport, { zoomBy });
  try {
    const scroll = new WheelEvent('wheel', {
      deltaY: 80,
      bubbles: true,
      cancelable: true,
    });
    content.dispatchEvent(scroll);
    expect(scroll.defaultPrevented).toBe(false);
    expect(innerWheel).toHaveBeenCalledOnce();
    content.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -80,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(zoomBy).toHaveBeenCalledOnce();
    expect(innerWheel).toHaveBeenCalledOnce();
  } finally {
    dispose();
    viewport.remove();
  }
});
