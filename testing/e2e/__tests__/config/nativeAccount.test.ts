import assert from 'node:assert/strict';
import test from 'node:test';

import { createNativeAccountLifecycle } from '../../config/nativeAccount.ts';
import { e2eSpec } from '../../config/suites.ts';
import type { RunningAuthStack } from '../../services/authStack/index.ts';

const EDITOR_SPEC = e2eSpec('specs/editor/creation/create-frame.e2e.ts');
const DESIGN_AGENT_SPEC = e2eSpec('specs/design-agent/prompt-to-design.e2e.ts');

function lifecycle(events: string[], options: { failStop?: boolean } = {}) {
  const env: Record<string, string | undefined> = {};
  const native = createNativeAccountLifecycle({
    remote: false,
    env,
    start: async (): Promise<RunningAuthStack> => {
      events.push('start');
      return {
        apiOrigin: 'http://localhost:3021',
        webOrigin: 'http://localhost:4173',
        mailpitApiOrigin: 'http://localhost:9',
        async stop() {
          events.push('stop');
          if (options.failStop === true) throw new Error('docker went away');
        },
      };
    },
    provision: async () => {
      events.push('provision');
      return { email: 'e2e@example.test', password: 'a long password' };
    },
    forgetKeychainSession: async () => {
      events.push('forget');
    },
  });
  return { native, env };
}

test('a native run starts from an empty Keychain, before the stack and the app exist', async () => {
  const events: string[] = [];
  const { native, env } = lifecycle(events);

  await native.prepare([[EDITOR_SPEC]]);

  // A session left by an earlier, killed run would otherwise be resumed by the app at launch.
  assert.deepEqual(events, ['forget', 'start', 'provision']);
  assert.equal(env.CRYSTAL_E2E_ACCOUNT_EMAIL, 'e2e@example.test');
});

test('a native run leaves no session in the Keychain, even when stopping the stack fails', async () => {
  const events: string[] = [];
  const { native } = lifecycle(events, { failStop: true });
  await native.prepare([[EDITOR_SPEC]]);
  events.length = 0;

  await assert.rejects(native.complete(), /docker went away/);

  assert.deepEqual(events, ['stop', 'forget']);
});

test('a run that needs no account still forgets any kept session on both ends', async () => {
  const events: string[] = [];
  const { native } = lifecycle(events);

  await native.prepare([DESIGN_AGENT_SPEC]);
  await native.complete();

  assert.deepEqual(events, ['forget', 'forget']);
});
