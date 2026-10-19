import { describe, expect, it, vi } from 'vitest';
import {
  LiveEditSession,
  type LiveEditProjection,
} from '../../src/interactions/LiveEditSession';

interface CanonicalState {
  value: number;
  writes: number;
}

interface Mutation {
  setValue(value: number): void;
}

interface Plan {
  value: number;
}

function harness() {
  const canonical: CanonicalState = { value: 10, writes: 0 };
  const identity = { current: {} as object };
  const preview = { value: null as number | null };
  const owner = Symbol('live-edit');
  const release = vi.fn(() => {
    preview.value = null;
  });
  const projection: LiveEditProjection<
    number,
    number,
    CanonicalState,
    Plan,
    Mutation
  > = {
    capture: (read) => read.value,
    begin: (_owner, snapshot) => {
      preview.value = snapshot;
    },
    preview: (_owner, intent) => {
      preview.value = intent;
    },
    prepareCommit: (intent, snapshot, latest) => ({
      value: latest.value + (intent - snapshot),
    }),
    applyCommit: (plan, mutation) => mutation.setValue(plan.value),
    release,
  };
  const runAction = vi.fn(
    async (
      _label: string,
      action: (mutation: Mutation) => void | Promise<void>,
    ) => {
      await action({
        setValue(value) {
          canonical.value = value;
          canonical.writes += 1;
        },
      });
    },
  );
  const session = new LiveEditSession({
    owner,
    projection,
    readLatest: () => canonical,
    getCommitIdentity: () => identity.current,
    runAction,
  });
  return {
    canonical,
    identity,
    preview,
    owner,
    release,
    projection,
    runAction,
    session,
  };
}

describe('LiveEditSession', () => {
  it('captures begin state, previews without canonical writes, and commits once against latest state', async () => {
    const { canonical, preview, runAction, session } = harness();
    session.begin();
    session.preview(15);
    session.preview(20);
    expect(preview.value).toBe(20);
    expect(canonical).toEqual({ value: 10, writes: 0 });

    canonical.value = 30; // remote/canonical change while preview is paused
    await session.commit('Adjust value');

    expect(canonical).toEqual({ value: 40, writes: 1 });
    expect(runAction).toHaveBeenCalledTimes(1);
    expect(runAction).toHaveBeenCalledWith(
      'Adjust value',
      expect.any(Function),
    );
    expect(preview.value).toBeNull();
  });

  it('runs the post-commit projection only after the action resolves', async () => {
    const { canonical, projection, runAction, session } = harness();
    const afterCommit = vi.fn();
    Object.assign(projection, { afterCommit });
    let resolveAction: (() => void) | undefined;
    runAction.mockImplementation(
      async (
        _label: string,
        action: (mutation: Mutation) => void | Promise<void>,
      ) => {
        await action({
          setValue(value) {
            canonical.value = value;
            canonical.writes += 1;
          },
        });
        await new Promise<void>((resolve) => {
          resolveAction = resolve;
        });
      },
    );
    session.begin();
    session.preview(20);

    const pending = session.commit('Adjust value');

    await vi.waitFor(() => {
      expect(resolveAction).toBeTypeOf('function');
    });
    expect(afterCommit).not.toHaveBeenCalled();
    resolveAction?.();
    await pending;
    expect(afterCommit).toHaveBeenCalledOnce();
    expect(afterCommit).toHaveBeenCalledWith({ value: 20 });
  });

  it('does not run the post-commit projection when the action rejects', async () => {
    const { projection, runAction, session } = harness();
    const afterCommit = vi.fn();
    Object.assign(projection, { afterCommit });
    runAction.mockRejectedValue(new Error('commit failed'));
    session.begin();
    session.preview(20);

    await expect(session.commit('Adjust value')).rejects.toThrow(
      'commit failed',
    );
    expect(afterCommit).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'cancels back to the exact canonical view without an action, duringPublication=%s',
    (duringPublication) => {
      const { canonical, preview, release, projection, runAction, session } =
        harness();
      session.begin();
      if (duringPublication) {
        const publish = projection.preview;
        projection.preview = (owner, intent) => {
          publish(owner, intent);
          session.cancel();
        };
      }
      session.preview(99);
      if (!duringPublication) session.cancel();
      expect(canonical).toEqual({ value: 10, writes: 0 });
      expect(preview.value).toBeNull();
      expect(runAction).not.toHaveBeenCalled();
      expect(release).toHaveBeenCalledTimes(1);
      for (const key of ['latestIntent', 'snapshot', 'commitIdentity'])
        expect(Reflect.get(session, key)).toBeUndefined();
      expect(Reflect.get(session, 'hasIntent')).toBe(false);
    },
  );

  it('releases exactly once when cancellation wins before begin', () => {
    const { release, session } = harness();

    session.cancel('destroy');
    session.cancel('pointer-loss');

    expect(release).toHaveBeenCalledTimes(1);
    expect(() => session.begin()).toThrow(
      'LiveEditSession can only begin once',
    );
  });

  it.each(['pointer-loss', 'target-deleted'] as const)(
    'uses the same terminal cleanup for %s',
    (reason) => {
      const { release, runAction, session } = harness();
      session.begin();
      session.preview(12);

      session.cancel(reason);

      expect(release).toHaveBeenCalledTimes(1);
      expect(runAction).not.toHaveBeenCalled();
    },
  );

  it('consumes commit/cancel/release exactly once across duplicate terminal calls', async () => {
    const { canonical, release, runAction, session } = harness();
    let execute!: () => Promise<void>;
    runAction.mockImplementation(
      (_label, action) =>
        new Promise<void>((resolve, reject) => {
          execute = async () => {
            try {
              await action({
                setValue(value) {
                  canonical.value = value;
                  canonical.writes += 1;
                },
              });
              resolve();
            } catch (error) {
              reject(error);
            }
          };
        }),
    );
    session.begin();
    session.preview(20);

    const first = session.commit('Adjust');
    const duplicate = session.commit('Adjust again');
    session.cancel('pointer-loss');
    expect(Reflect.get(session, 'latestIntent')).toBeUndefined();
    expect(Reflect.get(session, 'snapshot')).toBeUndefined();
    expect(Reflect.get(session, 'commitIdentity')).toBeUndefined();
    expect(canonical.writes).toBe(0);
    await execute();
    await Promise.all([first, duplicate]);

    expect(canonical.writes).toBe(1);
    expect(runAction).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('does not open an action when the session ends without a preview', async () => {
    const { release, runAction, session } = harness();
    session.begin();

    await session.commit('No-op');

    expect(runAction).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('releases its owner when preparing the commit throws', () => {
    const { projection, release, runAction, session } = harness();
    projection.prepareCommit = () => {
      throw new Error('invalid intent');
    };
    session.begin();
    session.preview(20);

    expect(() => session.commit('Invalid edit')).toThrow('invalid intent');

    expect(runAction).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('releases its owner when projection setup throws', () => {
    const { projection, release, session } = harness();
    projection.begin = () => {
      throw new Error('projection unavailable');
    };

    expect(() => session.begin()).toThrow('projection unavailable');

    expect(release).toHaveBeenCalledTimes(1);
  });

  it('rejects commit when the target identity changed after begin', async () => {
    const { canonical, identity, release, runAction, session } = harness();
    session.begin();
    session.preview(20);
    identity.current = {};

    expect(() => session.commit('Stale edit')).toThrow(
      'Live-edit commit target changed',
    );

    expect(canonical).toEqual({ value: 10, writes: 0 });
    expect(runAction).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('rejects a stale completion when identity changes while the action waits', async () => {
    const canonical: CanonicalState = { value: 10, writes: 0 };
    const identity = { current: {} as object };
    const release = vi.fn();
    let execute!: () => Promise<void>;
    const session = new LiveEditSession({
      owner: Symbol('queued-live-edit'),
      projection: {
        capture: (read: CanonicalState) => read.value,
        begin: () => {},
        preview: () => {},
        prepareCommit: (intent: number) => ({ value: intent }),
        applyCommit: (plan: Plan, mutation: Mutation) =>
          mutation.setValue(plan.value),
        release,
      },
      readLatest: () => canonical,
      getCommitIdentity: () => identity.current,
      runAction: (_label, action) =>
        new Promise<void>((resolve, reject) => {
          execute = async () => {
            try {
              await action({
                setValue(value) {
                  canonical.value = value;
                  canonical.writes += 1;
                },
              });
              resolve();
            } catch (error) {
              reject(error);
            }
          };
        }),
    });
    session.begin();
    session.preview(20);
    const commit = session.commit('Queued edit');
    identity.current = {};
    await execute();

    await expect(commit).rejects.toThrow('Live-edit commit target changed');
    expect(canonical).toEqual({ value: 10, writes: 0 });
    expect(release).toHaveBeenCalledTimes(1);
  });
});
