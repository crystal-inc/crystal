import assert from 'node:assert/strict';
import test from 'node:test';
import { _setGlobal } from '@wdio/globals';
import { continueNativeHeld } from '../../../harness/teams/nativeCollaboration.ts';
import {
  NATIVE_POINTER_PROTOCOL_VERSION,
  type NativePointerProgramRequest,
} from '../../../services/nativeRuntime/pointerProtocol.ts';

test('collaboration held continuation uses the current native protocol and only moves the original held pointer', async () => {
  const requests: NativePointerProgramRequest[] = [];
  const boundary = new Error('test stopped at native dispatch boundary');
  let releases = 0;
  _setGlobal(
    'browser',
    {
      async crystalBeginNativePointer(request: NativePointerProgramRequest) {
        requests.push(request);
        // Stop before native execution and evidence writing; exercise the real
        // continuation builder and parser without an app or artifact side effect.
        throw boundary;
      },
      async crystalReleaseNativePointer() {
        releases++;
      },
    },
    false,
  );

  await assert.rejects(
    continueNativeHeld({ x: 321.6, y: 210.4 }, 'held-continuation-contract'),
    (error: unknown) => error === boundary,
  );
  assert.deepEqual(requests, [
    {
      protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
      coordinateSpace: 'viewport-css-pixels',
      programId: 'held-continuation-contract',
      ticks: [
        { durationMs: 150, actions: [{ type: 'pointerMove', x: 322, y: 210 }] },
      ],
    },
  ]);
  assert.equal(releases, 0, 'the original held gesture alone owns its release');
});
