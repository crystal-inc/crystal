import assert from 'node:assert/strict';
import test from 'node:test';

import {
  parseE2EAuthStatus,
  settledE2EAuthRequest,
} from '../../../../harness/core/lifecycle/productAuth.ts';

test('the bridge status parses with and without a request', () => {
  assert.deepEqual(
    parseE2EAuthStatus('{"session":"unauthenticated","request":null}'),
    { session: 'unauthenticated', request: null },
  );
  assert.deepEqual(
    parseE2EAuthStatus(
      '{"session":"unauthenticated","request":{"id":2,"action":"sign-in","state":"failed","error":"invalid-credentials"}}',
    ),
    {
      session: 'unauthenticated',
      request: {
        id: 2,
        action: 'sign-in',
        state: 'failed',
        error: 'invalid-credentials',
      },
    },
  );
});

test('a malformed bridge status is refused rather than read as signed out', () => {
  assert.throws(() => parseE2EAuthStatus('{"request":null}'), /session state/);
  assert.throws(
    () => parseE2EAuthStatus('{"session":"signed-in","request":null}'),
    /session state/,
  );
  assert.throws(
    () =>
      parseE2EAuthStatus(
        '{"session":"authenticated","request":{"id":1,"action":"sign-in","state":"failed"}}',
      ),
    /malformed request/,
  );
  assert.throws(
    () =>
      parseE2EAuthStatus(
        '{"session":"authenticated","request":{"id":1,"action":"wave","state":"succeeded"}}',
      ),
    /malformed request/,
  );
});

const signedIn = (id: number, state: 'running' | 'succeeded') =>
  ({
    session: 'authenticated',
    request: { id, action: 'sign-in', state },
  }) as const;

test('only a request newer than the one seen before activation is an answer', () => {
  // A session that was already there, from an earlier request, says nothing about this one.
  assert.equal(
    settledE2EAuthRequest(signedIn(3, 'succeeded'), 'sign-in', 3),
    null,
  );
  assert.equal(
    settledE2EAuthRequest(
      { session: 'unauthenticated', request: null },
      'sign-in',
      0,
    ),
    null,
  );
  assert.equal(
    settledE2EAuthRequest(signedIn(4, 'running'), 'sign-in', 3),
    null,
  );
  assert.deepEqual(
    settledE2EAuthRequest(signedIn(4, 'succeeded'), 'sign-in', 3),
    signedIn(4, 'succeeded'),
  );
});

test("a failed request fails with the product's own reason", () => {
  assert.throws(
    () =>
      settledE2EAuthRequest(
        {
          session: 'unauthenticated',
          request: {
            id: 1,
            action: 'sign-in',
            state: 'failed',
            error: 'invalid-credentials',
          },
        },
        'sign-in',
        0,
      ),
    /sign-in failed: invalid-credentials \(session unauthenticated\)/,
  );
});

test('a newer request for a different action is not mistaken for this one', () => {
  assert.throws(
    () =>
      settledE2EAuthRequest(
        {
          session: 'unauthenticated',
          request: { id: 2, action: 'sign-out', state: 'succeeded' },
        },
        'sign-in',
        1,
      ),
    /expected "sign-in"/,
  );
});
