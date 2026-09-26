import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

import {
  E2E_ACCOUNT_ENV,
  prepareE2EAccount,
  readE2EAccount,
  specEntriesNeedE2EAccount,
} from '../../config/e2eAccount.ts';
import { e2eSpec } from '../../config/suites.ts';
import type { RunningAuthStack } from '../../services/authStack/index.ts';

const EDITOR_SPEC = e2eSpec('specs/editor/creation/create-frame.e2e.ts');
const AUTH_SPEC = e2eSpec('specs/auth/session-survives-reset.e2e.ts');
const DESIGN_AGENT_SPEC = e2eSpec('specs/design-agent/prompt-to-design.e2e.ts');
const DESIGN_AGENT_ROLLBACK_SPEC = e2eSpec(
  'specs/design-agent/commit-rollback.e2e.ts',
);

test('only specs on the static E2E server need the E2E account', () => {
  assert.equal(specEntriesNeedE2EAccount([[EDITOR_SPEC]]), true);
  assert.equal(specEntriesNeedE2EAccount([[AUTH_SPEC]]), true);
  assert.equal(
    specEntriesNeedE2EAccount([DESIGN_AGENT_SPEC, DESIGN_AGENT_ROLLBACK_SPEC]),
    false,
  );
  assert.equal(
    specEntriesNeedE2EAccount([[EDITOR_SPEC], DESIGN_AGENT_SPEC]),
    true,
  );
  assert.equal(specEntriesNeedE2EAccount([]), false);
});

test('worker file URLs are read the same way as launcher paths', () => {
  assert.equal(
    specEntriesNeedE2EAccount([pathToFileURL(DESIGN_AGENT_SPEC).href]),
    false,
  );
  assert.equal(
    specEntriesNeedE2EAccount([pathToFileURL(EDITOR_SPEC).href]),
    true,
  );
});

test('exclusions never count, and a glob is judged by the directory it covers', () => {
  assert.equal(
    specEntriesNeedE2EAccount([
      e2eSpec('specs/design-agent/**/*.e2e.ts'),
      `!${EDITOR_SPEC}`,
    ]),
    false,
  );
  // A glob wider than one own-session directory may reach a static-server spec, so it
  // is treated as needing the account rather than guessed away.
  assert.equal(specEntriesNeedE2EAccount([e2eSpec('specs/**/*.e2e.ts')]), true);
});

function fakeStack(events: string[]): RunningAuthStack {
  return {
    apiOrigin: 'http://localhost:3021',
    webOrigin: 'http://localhost:4173',
    mailpitApiOrigin: 'http://localhost:9',
    async stop() {
      events.push('stop');
    },
  };
}

test('a run of design-agent specs alone never starts the auth stack', async () => {
  const events: string[] = [];
  const env: Record<string, string | undefined> = {};
  const prepared = await prepareE2EAccount({
    specs: [DESIGN_AGENT_SPEC],
    remote: false,
    env,
    start: async () => {
      events.push('start');
      return fakeStack(events);
    },
    provision: async () => {
      events.push('provision');
      return { email: 'a@crystal.test', password: 'p' };
    },
  });

  assert.equal(prepared, null);
  assert.deepEqual(events, []);
  assert.deepEqual(env, {});
});

test('a run that needs the account starts the stack, provisions, and hands the account on', async () => {
  const events: string[] = [];
  const env: Record<string, string | undefined> = {};
  const prepared = await prepareE2EAccount({
    specs: [[EDITOR_SPEC], DESIGN_AGENT_SPEC],
    remote: false,
    env,
    start: async () => {
      events.push('start');
      return fakeStack(events);
    },
    provision: async () => {
      events.push('provision');
      return { email: 'a@crystal.test', password: 'secret' };
    },
  });

  assert.notEqual(prepared, null);
  assert.deepEqual(events, ['start', 'provision']);
  assert.deepEqual(env, {
    [E2E_ACCOUNT_ENV.apiOrigin]: 'http://localhost:3021',
    [E2E_ACCOUNT_ENV.email]: 'a@crystal.test',
    [E2E_ACCOUNT_ENV.password]: 'secret',
    [E2E_ACCOUNT_ENV.mailpitApiOrigin]: 'http://localhost:9',
  });
  assert.deepEqual(readE2EAccount(env), {
    apiOrigin: 'http://localhost:3021',
    email: 'a@crystal.test',
    password: 'secret',
    mailpitApiOrigin: 'http://localhost:9',
  });
  await prepared?.stop();
  assert.deepEqual(events, ['start', 'provision', 'stop']);
});

test('a failed provisioning stops the stack it started and reports the failure', async () => {
  const events: string[] = [];
  await assert.rejects(
    prepareE2EAccount({
      specs: [[EDITOR_SPEC]],
      remote: false,
      env: {},
      start: async () => {
        events.push('start');
        return fakeStack(events);
      },
      provision: async () => {
        throw new Error('mail never arrived');
      },
    }),
    /mail never arrived/,
  );
  assert.deepEqual(events, ['start', 'stop']);
});

test('a remote session refuses to pretend the local stack is reachable', async () => {
  const events: string[] = [];
  await assert.rejects(
    prepareE2EAccount({
      specs: [[EDITOR_SPEC]],
      remote: true,
      env: {},
      start: async () => {
        events.push('start');
        return fakeStack(events);
      },
      provision: async () => ({ email: 'a@crystal.test', password: 'p' }),
    }),
    /remote.*local auth stack/i,
  );
  assert.deepEqual(events, []);
});

test('a worker without a handed-on account names what is missing', () => {
  assert.throws(
    () => readE2EAccount({ [E2E_ACCOUNT_ENV.apiOrigin]: 'http://localhost:3021' }),
    /CRYSTAL_E2E_ACCOUNT_EMAIL.*CRYSTAL_E2E_ACCOUNT_PASSWORD.*CRYSTAL_E2E_MAILPIT_ORIGIN/,
  );
});
