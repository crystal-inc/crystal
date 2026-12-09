import { describe, expect, it, vi } from 'vitest';
import {
  E2EResetCoordinator,
  type E2EResetDependencies,
} from '@/features/e2e-fixtures/resetCoordinator';

const EMPTY_REQUEST = {
  scenarioId: 'empty',
  viewport: { x: 0, y: 0, scale: 1 },
  sessionStorage: 'clear',
} as const;

function dependencies(overrides: Partial<E2EResetDependencies> = {}): {
  deps: E2EResetDependencies;
  order: string[];
} {
  const order: string[] = [];
  let now = 0;
  const phase = (name: string) =>
    vi.fn(async () => {
      order.push(name);
      now += 1;
    });
  return {
    order,
    deps: {
      bootId: 'boot-1',
      getEngineId: () => 'engine-1',
      now: () => now,
      beginReset: phase('begin'),
      waitForActionsIdle: phase('idle'),
      cancelTransient: phase('cancel'),
      rebuildScenario: vi.fn(async (request) => {
        order.push(`rebuild:${request.scenarioId}`);
        now += 1;
      }),
      resetTransient: phase('transient'),
      resetStorage: vi.fn(async (request) => {
        order.push(`storage:${request.sessionStorage}`);
        now += 1;
      }),
      settleRenderer: vi.fn(async () => {
        order.push('settle');
        now += 1;
        return true;
      }),
      waitForAccessibility: phase('accessibility'),
      validate: vi.fn(async (request) => {
        order.push(`validate:${request.scenarioId}`);
        now += 1;
      }),
      endReset: vi.fn(() => order.push('end')),
      ...overrides,
    },
  };
}

describe('E2EResetCoordinator', () => {
  it('runs the reset phases in order and publishes a validated ready report', async () => {
    const { deps, order } = dependencies();
    const coordinator = new E2EResetCoordinator(deps);

    const viewport = { x: 275, y: -140, scale: 0.125 };
    const report = await coordinator.request({
      scenarioId: 'empty',
      viewport,
      sessionStorage: 'clear',
    });

    expect(order).toEqual([
      'begin',
      'idle',
      'cancel',
      'rebuild:empty',
      'transient',
      'storage:clear',
      'idle',
      'settle',
      'accessibility',
      'validate:empty',
      'end',
    ]);
    expect(report).toMatchObject({
      state: 'ready',
      scenarioId: 'empty',
      viewport,
      sessionStorage: 'clear',
      generation: 1,
      bootId: 'boot-1',
      engineId: 'engine-1',
    });
    expect(Object.keys(report.timings)).toEqual([
      'freeze',
      'preIdle',
      'cancel',
      'rebuild',
      'transient',
      'storage',
      'postIdle',
      'renderer',
      'accessibility',
      'validate',
    ]);
    expect(coordinator.getSnapshot()).toEqual(report);
  });

  it('preserves session storage only when the request explicitly asks for it', async () => {
    const { deps, order } = dependencies();
    const coordinator = new E2EResetCoordinator(deps);

    const report = await coordinator.request({
      scenarioId: 'text-properties',
      viewport: { x: 0, y: 0, scale: 1 },
      sessionStorage: 'preserve',
    });

    expect(order).toContain('storage:preserve');
    expect(report).toMatchObject({
      state: 'ready',
      scenarioId: 'text-properties',
      sessionStorage: 'preserve',
    });
  });

  it('serializes concurrent requests and only publishes the latest terminal generation', async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const { deps, order } = dependencies({
      rebuildScenario: vi.fn(async () => {
        order.push('rebuild:empty');
        if (order.filter((entry) => entry === 'rebuild:empty').length === 1) {
          await firstGate;
        }
      }),
    });
    const coordinator = new E2EResetCoordinator(deps);

    const first = coordinator.request(EMPTY_REQUEST);
    await vi.waitFor(() =>
      expect(deps.rebuildScenario).toHaveBeenCalledTimes(1),
    );
    const second = coordinator.request(EMPTY_REQUEST);
    await Promise.resolve();
    expect(deps.rebuildScenario).toHaveBeenCalledTimes(1);
    releaseFirst();
    await Promise.all([first, second]);

    expect(deps.rebuildScenario).toHaveBeenCalledTimes(2);
    expect(coordinator.getSnapshot()).toMatchObject({
      state: 'ready',
      scenarioId: 'empty',
      generation: 2,
    });
  });

  it('publishes failure and always re-enables the engine', async () => {
    const failure = new Error('invalid page topology');
    const { deps, order } = dependencies({
      validate: vi.fn(async () => {
        throw failure;
      }),
    });
    const coordinator = new E2EResetCoordinator(deps);

    await expect(coordinator.request(EMPTY_REQUEST)).rejects.toBe(failure);

    expect(order.at(-1)).toBe('end');
    expect(coordinator.getSnapshot()).toMatchObject({
      state: 'failed',
      scenarioId: 'empty',
      generation: 1,
      reason: 'invalid page topology',
      timings: {
        freeze: 1,
        preIdle: 1,
        cancel: 1,
        rebuild: 1,
        transient: 1,
        storage: 1,
        postIdle: 1,
        renderer: 1,
        accessibility: 1,
      },
    });
  });

  it('publishes terminal readiness only after input is re-enabled', async () => {
    let stateAtEnd: ReturnType<E2EResetCoordinator['getSnapshot']>['state'] =
      'idle';
    const { deps } = dependencies({
      endReset: vi.fn(() => {
        stateAtEnd = coordinator.getSnapshot().state;
      }),
    });
    const coordinator = new E2EResetCoordinator(deps);

    await coordinator.request(EMPTY_REQUEST);

    expect(stateAtEnd).toBe('applying');
    expect(coordinator.getSnapshot().state).toBe('ready');
  });
});
