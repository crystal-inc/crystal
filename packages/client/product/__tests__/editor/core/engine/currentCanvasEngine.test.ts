import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getCurrentCanvasEngine,
  publishCurrentCanvasEngine,
  subscribeCurrentCanvasEngine,
  type CanvasEngineResetPort,
} from '@/features/editor/core/engine/currentCanvasEngine';

function port(id: string): CanvasEngineResetPort {
  return {
    id,
    beginReset: vi.fn(async () => undefined),
    endReset: vi.fn(),
    resync: vi.fn(),
    settleApplied: vi.fn(async () => true),
  };
}

afterEach(() => publishCurrentCanvasEngine(null));

describe('currentCanvasEngine', () => {
  it('publishes one mounted reset port and notifies on identity changes', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeCurrentCanvasEngine(listener);
    const engine = port('engine-1');

    publishCurrentCanvasEngine(engine);
    publishCurrentCanvasEngine(engine);

    expect(getCurrentCanvasEngine()).toBe(engine);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});
