import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../../../harness/core/wait.ts';

function installWdioFaithfulWait(maxAttempts: number): void {
  _setGlobal(
    'browser',
    {
      async waitUntil(
        condition: () => Promise<boolean>,
        options: { readonly timeoutMsg: string },
      ) {
        let lastCallbackError: unknown;
        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
          try {
            if (await condition()) return true;
          } catch (error: unknown) {
            lastCallbackError = error;
          }
        }
        if (lastCallbackError !== undefined) {
          const reason =
            lastCallbackError instanceof Error
              ? lastCallbackError.message
              : String(lastCallbackError);
          throw new Error(
            `waitUntil condition failed with the following reason: ${reason}`,
          );
        }
        throw new Error(options.timeoutMsg);
      },
    },
    false,
  );
}

test('waitUntilValue returns the matching observable value through browser.waitUntil', async () => {
  const observed = [1, 2, 3];
  const optionsSeen: unknown[] = [];
  _setGlobal(
    'browser',
    {
      async waitUntil(condition: () => Promise<boolean>, options: unknown) {
        optionsSeen.push(options);
        while (!(await condition())) {
          // Ask again.
        }
        return true;
      },
    },
    false,
  );

  const value = await waitUntilValue(
    async () => observedValue(observed.shift() ?? 3),
    (candidate) => candidate === 3,
    { description: 'position to settle', timeout: 321, interval: 17 },
  );

  assert.equal(value, 3);
  assert.deepEqual(optionsSeen, [
    {
      timeout: 321,
      interval: 17,
      timeoutMsg: 'Timed out waiting for position to settle',
    },
  ]);
});

test('default wait options preserve the WDIO-configured timeout and interval', async () => {
  const optionsSeen: unknown[] = [];
  _setGlobal(
    'browser',
    {
      async waitUntil(condition: () => Promise<boolean>, options: unknown) {
        optionsSeen.push(options);
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );

  await waitUntilValue(
    async () => observedValue('ready'),
    (candidate) => candidate === 'ready',
    { description: 'default timing' },
  );

  assert.deepEqual(optionsSeen, [
    {
      timeoutMsg: 'Timed out waiting for default timing',
    },
  ]);
});

test('timeout reports the last value and retryable error under WDIO callback wrapping', async () => {
  installWdioFaithfulWait(3);
  const observations = [
    observedValue({ x: 40, y: 280 }),
    retryableObservation(new Error('X/Y inputs are temporarily stale')),
    observedValue({ x: 41, y: 280 }),
  ];

  await assert.rejects(
    waitUntilValue(
      async () => observations.shift() ?? observedValue({ x: 41, y: 280 }),
      () => false,
      {
        description: 'position {x: 320, y: 280}',
      },
    ),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /position \{x: 320, y: 280\}/);
      assert.match(error.message, /last observed: \{"x":41,"y":280\}/i);
      assert.match(
        error.message,
        /last retryable error: Error: X\/Y inputs are temporarily stale/i,
      );
      assert.ok(error.cause instanceof Error);
      assert.equal(
        error.cause.message,
        'Timed out waiting for position {x: 320, y: 280}',
      );
      return true;
    },
  );
});

test('retryable absence is retried and reported when no value was observed', async () => {
  installWdioFaithfulWait(2);

  await assert.rejects(
    waitUntilValue(
      async () =>
        retryableObservation(new Error('X and Y are not materialized')),
      () => true,
      { description: 'session value' },
    ),
    /last observed: <none>.*last retryable error: Error: X and Y are not materialized/i,
  );
});

for (const failure of [
  new Error('Expected renderer diagnostic is duplicated'),
  new Error('Expected one accessible name, found 2'),
  new Error('Visible X position must be finite'),
] as const) {
  test(`fatal observation stops WDIO retry immediately: ${failure.message}`, async () => {
    let callbacks = 0;
    installWdioFaithfulWait(5);

    await assert.rejects(
      waitUntilValue(
        async () => {
          callbacks += 1;
          throw failure;
        },
        () => false,
        { description: 'fatal invariant' },
      ),
      (error: unknown) => error === failure,
    );
    assert.equal(callbacks, 1);
  });
}

test('predicate failures are fatal without relying on driver error identity', async () => {
  let callbacks = 0;
  const predicateError = new Error('predicate programming failure');
  installWdioFaithfulWait(5);

  await assert.rejects(
    waitUntilValue(
      async () => {
        callbacks += 1;
        return observedValue(1);
      },
      () => {
        throw predicateError;
      },
      { description: 'predicate' },
    ),
    (error: unknown) => error === predicateError,
  );
  assert.equal(callbacks, 1);
});

test('driver or session failures are not mislabeled as observable timeouts', async () => {
  const driverFailure = new Error('invalid session id: session was closed');
  _setGlobal(
    'browser',
    {
      async waitUntil() {
        throw driverFailure;
      },
    },
    false,
  );

  await assert.rejects(
    waitUntilValue(
      async () => observedValue(1),
      () => false,
      { description: 'position to settle' },
    ),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(
        error.message,
        'Observable wait for position to settle failed',
      );
      assert.equal(error.cause, driverFailure);
      assert.doesNotMatch(error.message, /timed out/i);
      return true;
    },
  );
});
