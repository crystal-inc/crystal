import type {
  E2EScenarioId,
  E2EScenarioRequest,
  E2EViewportPrecondition,
} from './scenarioCatalog';

export type E2EResetPhase =
  | 'freeze'
  | 'preIdle'
  | 'cancel'
  | 'rebuild'
  | 'transient'
  | 'storage'
  | 'postIdle'
  | 'renderer'
  | 'accessibility'
  | 'validate';

export type E2EResetTimings = Readonly<Record<E2EResetPhase, number>>;
export type E2EResetPartialTimings = Readonly<
  Partial<Record<E2EResetPhase, number>>
>;

interface E2EResetIdentity {
  readonly scenarioId: E2EScenarioId;
  readonly viewport: E2EViewportPrecondition;
  readonly sessionStorage: E2EScenarioRequest['sessionStorage'];
  readonly generation: number;
  readonly bootId: string;
  readonly engineId: string;
}

export interface E2EResetReady extends E2EResetIdentity {
  readonly state: 'ready';
  readonly timings: E2EResetTimings;
}

export type E2EResetStatus =
  | {
      readonly state: 'idle';
      readonly generation: 0;
      readonly bootId: string;
      readonly engineId: null;
    }
  | (E2EResetIdentity & { readonly state: 'applying' })
  | E2EResetReady
  | (E2EResetIdentity & {
      readonly state: 'failed';
      readonly reason: string;
      readonly timings: E2EResetPartialTimings;
    });

export interface E2EResetDependencies {
  readonly bootId: string;
  getEngineId(): string;
  now(): number;
  beginReset(): Promise<void>;
  waitForActionsIdle(): Promise<void>;
  cancelTransient(): void | Promise<void>;
  rebuildScenario(request: E2EScenarioRequest): void | Promise<void>;
  resetTransient(request: E2EScenarioRequest): void | Promise<void>;
  resetStorage(request: E2EScenarioRequest): void | Promise<void>;
  settleRenderer(): Promise<boolean>;
  waitForAccessibility(): void | Promise<void>;
  validate(request: E2EScenarioRequest): void | Promise<void>;
  endReset(): void;
}

type Listener = () => void;

export class E2EResetCoordinator {
  private readonly dependencies: E2EResetDependencies;
  private readonly listeners = new Set<Listener>();
  private generation = 0;
  private tail: Promise<void> = Promise.resolve();
  private snapshot: E2EResetStatus;

  constructor(dependencies: E2EResetDependencies) {
    this.dependencies = dependencies;
    this.snapshot = {
      state: 'idle',
      generation: 0,
      bootId: dependencies.bootId,
      engineId: null,
    };
  }

  getSnapshot = (): E2EResetStatus => this.snapshot;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  request(request: E2EScenarioRequest): Promise<E2EResetReady> {
    const generation = ++this.generation;
    const requestSnapshot = {
      scenarioId: request.scenarioId,
      viewport: { ...request.viewport },
      sessionStorage: request.sessionStorage,
    };
    const job = this.tail.then(() => this.execute(requestSnapshot, generation));
    this.tail = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }

  private async execute(
    request: E2EScenarioRequest,
    generation: number,
  ): Promise<E2EResetReady> {
    const engineId = this.dependencies.getEngineId();
    const identity: E2EResetIdentity = {
      scenarioId: request.scenarioId,
      viewport: request.viewport,
      sessionStorage: request.sessionStorage,
      generation,
      bootId: this.dependencies.bootId,
      engineId,
    };
    this.publishIfLatest({ ...identity, state: 'applying' });
    const timings = {} as Record<E2EResetPhase, number>;
    let resetStarted = false;

    const phase = async (
      name: E2EResetPhase,
      action: () => void | Promise<void>,
    ): Promise<void> => {
      const startedAt = this.dependencies.now();
      await action();
      timings[name] = this.dependencies.now() - startedAt;
    };
    const endReset = (): void => {
      if (!resetStarted) return;
      this.dependencies.endReset();
      resetStarted = false;
    };

    try {
      resetStarted = true;
      await phase('freeze', () => this.dependencies.beginReset());
      await phase('preIdle', () => this.dependencies.waitForActionsIdle());
      await phase('cancel', () => this.dependencies.cancelTransient());
      await phase('rebuild', () => this.dependencies.rebuildScenario(request));
      await phase('transient', () => this.dependencies.resetTransient(request));
      await phase('storage', () => this.dependencies.resetStorage(request));
      await phase('postIdle', () => this.dependencies.waitForActionsIdle());
      await phase('renderer', async () => {
        if (!(await this.dependencies.settleRenderer())) {
          throw new Error('Renderer did not acknowledge the reset');
        }
      });
      await phase('accessibility', () =>
        this.dependencies.waitForAccessibility(),
      );
      await phase('validate', () => this.dependencies.validate(request));
      endReset();

      const report: E2EResetReady = {
        ...identity,
        state: 'ready',
        timings: { ...timings },
      };
      this.publishIfLatest(report);
      return report;
    } catch (error) {
      endReset();
      this.publishIfLatest({
        ...identity,
        state: 'failed',
        reason: error instanceof Error ? error.message : String(error),
        timings: { ...timings },
      });
      throw error;
    } finally {
      endReset();
    }
  }

  private publishIfLatest(status: E2EResetStatus): void {
    if (status.generation !== this.generation) return;
    this.snapshot = status;
    for (const listener of this.listeners) listener();
  }
}
