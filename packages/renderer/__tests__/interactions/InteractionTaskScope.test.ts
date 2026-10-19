import { describe, expect, it } from 'vitest';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';

function deferred(): {
  promise: Promise<void>;
  resolve: () => void;
} {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('InteractionTaskScope', () => {
  it('waits for work already in flight without waiting on the shortcut that follows it', async () => {
    const scope = new InteractionTaskScope();
    const rotation = deferred();
    scope.track(rotation.promise);
    let componentStarted = false;
    const component = scope.awaitCurrentTasks().then(() => {
      componentStarted = true;
    });
    scope.track(component);
    await Promise.resolve();
    expect(componentStarted).toBe(false);
    rotation.resolve();
    await component;
    expect(componentStarted).toBe(true);
  });

  it('invalidates the previous generation, freezes new work, and drains tracked work', async () => {
    const scope = new InteractionTaskScope();
    const oldGeneration = scope.capture();
    const task = deferred();
    scope.track(task.promise);

    let drained = false;
    const reset = scope.beginReset().then(() => {
      drained = true;
    });

    expect(scope.canStart()).toBe(false);
    expect(scope.isCurrent(oldGeneration)).toBe(false);
    await Promise.resolve();
    expect(drained).toBe(false);

    task.resolve();
    await reset;
    scope.endReset();

    expect(scope.canStart()).toBe(true);
    expect(scope.isCurrent(oldGeneration)).toBe(false);
    expect(scope.isCurrent(scope.capture())).toBe(true);
  });

  it('removes rejected tasks from the drain without rejecting reset', async () => {
    const scope = new InteractionTaskScope();
    const failure = Promise.reject(new Error('interaction failed'));
    scope.track(failure).catch(() => undefined);

    await expect(scope.beginReset()).resolves.toBeUndefined();
    scope.endReset();
    await expect(scope.beginReset()).resolves.toBeUndefined();
  });

  it('keeps draining when a settling task registers more work', async () => {
    const scope = new InteractionTaskScope();
    const first = deferred();
    const nested = deferred();
    const registered = deferred();
    scope.track(
      first.promise.then(() => {
        scope.track(nested.promise);
        registered.resolve();
      }),
    );

    let drained = false;
    const reset = scope.beginReset().then(() => {
      drained = true;
    });

    first.resolve();
    await registered.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(drained).toBe(false);

    nested.resolve();
    await reset;
    expect(drained).toBe(true);
  });
});

it('abandoning a presentation does not reject an already accepted document command', async () => {
  const scope = new InteractionTaskScope(),
    gate = deferred();
  const command = scope.capture(),
    presentation = scope.capturePresentation();
  let written = false,
    revealed = false;
  const task = scope.track(
    gate.promise.then(() => {
      if (scope.isCurrent(command)) written = true;
      if (scope.isPresentationCurrent(presentation)) revealed = true;
    }),
  );
  scope.cancelPresentation();
  gate.resolve();
  await task;
  expect(written).toBe(true);
  expect(revealed).toBe(false);
  expect(scope.canStart()).toBe(true);
});
