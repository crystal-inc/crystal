import { describe, it, expect, vi } from 'vitest';
import { InspirationRailHandler } from '../../src/interactions/handlers/InspirationRailHandler';
import type { EngineContext } from '../../src/core/EnginePlugin';
import type { RailRect } from '../../src/rendering/InspirationRailRenderer';

const RAIL_RECTS: RailRect[] = [
  { layoutId: 'L1', world: { x: 1000, y: 0, width: 200, height: 160 } },
  { layoutId: 'L2', world: { x: 1000, y: 200, width: 200, height: 160 } },
];

function makeCanvas(): HTMLCanvasElement {
  return {
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 }),
  } as unknown as HTMLCanvasElement;
}

function makeContext(rects: RailRect[]): {
  context: EngineContext;
  setLocalKey: ReturnType<typeof vi.fn>;
} {
  const setLocalKey = vi.fn();
  const rail = { getRailRects: () => rects };
  const context = {
    getPlugin: (name: string) => (name === 'inspirationRail' ? rail : undefined),
    state: { getViewport: () => ({ x: 0, y: 0, scale: 1 }) },
    presence: { setLocalKey },
  } as unknown as EngineContext;
  return { context, setLocalKey };
}

function pointerEvent(clientX: number, clientY: number, button = 0): PointerEvent {
  return { clientX, clientY, button } as unknown as PointerEvent;
}

describe('InspirationRailHandler', () => {
  it('has priority above SelectionHandler (50)', () => {
    const handler = new InspirationRailHandler();
    expect(handler.priority).toBe(90);
    expect(handler.priority).toBeGreaterThan(50);
  });

  it('hits L2 and writes the selected presence key', () => {
    const { context, setLocalKey } = makeContext(RAIL_RECTS);
    const handler = new InspirationRailHandler();
    handler.init(context);
    const canvas = makeCanvas();
    const event = pointerEvent(1100, 240);

    expect(handler.canHandle(event, canvas)).toBe(true);
    handler.onPointerDown(event, canvas);
    expect(setLocalKey).toHaveBeenCalledWith('ai/inspiration/selected', { layoutId: 'L2' });
  });

  it('hits L1 inside its rect', () => {
    const { context, setLocalKey } = makeContext(RAIL_RECTS);
    const handler = new InspirationRailHandler();
    handler.init(context);
    const canvas = makeCanvas();
    const event = pointerEvent(1100, 80);

    expect(handler.canHandle(event, canvas)).toBe(true);
    handler.onPointerDown(event, canvas);
    expect(setLocalKey).toHaveBeenCalledWith('ai/inspiration/selected', { layoutId: 'L1' });
  });

  it('does not handle a point outside all rects', () => {
    const { context, setLocalKey } = makeContext(RAIL_RECTS);
    const handler = new InspirationRailHandler();
    handler.init(context);
    const canvas = makeCanvas();
    const event = pointerEvent(100, 80);

    expect(handler.canHandle(event, canvas)).toBe(false);
    handler.onPointerDown(event, canvas);
    expect(setLocalKey).not.toHaveBeenCalled();
  });

  it('does not handle when the rail has no rects', () => {
    const { context } = makeContext([]);
    const handler = new InspirationRailHandler();
    handler.init(context);
    const canvas = makeCanvas();

    expect(handler.canHandle(pointerEvent(1100, 240), canvas)).toBe(false);
  });

  it('does not handle non-primary buttons', () => {
    const { context } = makeContext(RAIL_RECTS);
    const handler = new InspirationRailHandler();
    handler.init(context);
    const canvas = makeCanvas();

    expect(handler.canHandle(pointerEvent(1100, 240, 2), canvas)).toBe(false);
  });
});
