import { describe, expect, it, vi } from 'vitest';
import {
  E2EResetCoordinator,
  type E2EResetDependencies,
} from '@/features/e2e-fixtures/resetCoordinator';

function dependencies(
  overrides: Partial<E2EResetDependencies> = {},
): { deps: E2EResetDependencies; order: string[] } {
  const order: string[] = [];
  let now = 0;
  const phase = (name: string) => vi.fn(async () => {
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
      rebuildFixture: vi.fn(async (fixtureId) => {
        order.push(`rebuild:${fixtureId}`);
        now += 1;
      }),
      resetTransient: phase('transient'),
      clearSessionStorage: phase('session'),
      settleRenderer: vi.fn(async () => {
        order.push('settle');
        now += 1;
        return true;
      }),
      waitForAccessibility: phase('accessibility'),
      validate: vi.fn(async (fixtureId) => {
        order.push(`validate:${fixtureId}`);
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

    const report = await coordinator.request('single-rectangle');

    expect(order).toEqual([
      'begin',
      'idle',
      'cancel',
      'rebuild:single-rectangle',
      'transient',
      'session',
      'idle',
      'settle',
      'accessibility',
      'validate:single-rectangle',
      'end',
    ]);
    expect(report).toMatchObject({
      state: 'ready',
      fixtureId: 'single-rectangle',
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

  it('serializes concurrent requests and only publishes the latest terminal generation', async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const { deps, order } = dependencies({
      rebuildFixture: vi.fn(async (fixtureId) => {
        order.push(`rebuild:${fixtureId}`);
        if (fixtureId === 'single-rectangle') await firstGate;
      }),
    });
    const coordinator = new E2EResetCoordinator(deps);

    const first = coordinator.request('single-rectangle');
    await Promise.resolve();
    const second = coordinator.request('text-editing');
    releaseFirst();
    await Promise.all([first, second]);

    expect(order.indexOf('rebuild:text-editing')).toBeGreaterThan(
      order.indexOf('end'),
    );
    expect(coordinator.getSnapshot()).toMatchObject({
      state: 'ready',
      fixtureId: 'text-editing',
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

    await expect(coordinator.request('single-rectangle')).rejects.toBe(failure);

    expect(order.at(-1)).toBe('end');
    expect(coordinator.getSnapshot()).toMatchObject({
      state: 'failed',
      fixtureId: 'single-rectangle',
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
    let coordinator!: E2EResetCoordinator;
    const { deps } = dependencies({
      endReset: vi.fn(() => {
        stateAtEnd = coordinator.getSnapshot().state;
      }),
    });
    coordinator = new E2EResetCoordinator(deps);

    await coordinator.request('single-rectangle');

    expect(stateAtEnd).toBe('applying');
    expect(coordinator.getSnapshot().state).toBe('ready');
  });
});
