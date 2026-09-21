import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';

import { isPortFree, startAuthStack } from '../../../services/authStack/index.ts';
import { resolveE2EApiServer } from '../../../config/apiServer.ts';

// This test starts real containers and a real server process, so it needs Docker and several
// minutes. `pnpm e2e:check` runs every *.test.ts file and must stay runnable on a machine
// without Docker, hence the explicit opt-in rather than a probe that would silently change
// what the suite covers depending on the machine it lands on.
const STACK_TEST_ENABLED = process.env.CRYSTAL_E2E_STACK_TEST === '1';
const SKIP_REASON =
  'set CRYSTAL_E2E_STACK_TEST=1 to run: starts Docker containers and the real API server';

test(
  'startAuthStack serves real auth on the fixed API port and frees it on stop',
  { skip: STACK_TEST_ENABLED ? false : SKIP_REASON, timeout: 300_000 },
  async () => {
    const { port } = resolveE2EApiServer();
    const stack = await startAuthStack({ log: (line) => console.log(`[auth-stack] ${line}`) });
    try {
      // 401, not 200: auth is mounted and answers, and nobody is signed in yet.
      const session = await fetch(`${stack.apiOrigin}/auth/session`, {
        headers: { Origin: stack.webOrigin },
      });
      assert.equal(session.status, 401);

      // The web origin is the one the server admits: a registration from it is accepted.
      const email = `stack-${randomBytes(6).toString('hex')}@e2e.crystal.test`;
      const register = await fetch(`${stack.apiOrigin}/auth/password/register`, {
        method: 'POST',
        headers: { Origin: stack.webOrigin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, displayName: 'E2E stack' }),
      });
      assert.equal(register.status, 200, await register.text());
    } finally {
      await stack.stop();
    }

    // Idempotent: a second stop (e.g. an after-hook racing a failure path) is harmless.
    await stack.stop();
    assert.equal(await isPortFree(port), true, `API port ${port} must be free after stop()`);
  },
);
