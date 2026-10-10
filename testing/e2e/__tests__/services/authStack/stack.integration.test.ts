import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import type { ContractRouterClient } from '@orpc/contract';
import { onboardingContract } from '@repo/api-contracts/onboarding';
import { E2E_NATIVE_APP_ORIGIN } from '../../../services/authStack/serverEnv.ts';

import {
  isPortFree,
  provisionTestAccount,
  startAuthStack,
} from '../../../services/authStack/index.ts';
import { resolveE2EApiServer } from '../../../config/apiServer.ts';

// This test starts real containers and a real server process, so it needs Docker and several
// minutes. `pnpm e2e:check` runs every *.test.ts file and must stay runnable on a machine
// without Docker, hence the explicit opt-in rather than a probe that would silently change
// what the suite covers depending on the machine it lands on.
const STACK_TEST_ENABLED = process.env.CRYSTAL_E2E_STACK_TEST === '1';
const SKIP_REASON =
  'set CRYSTAL_E2E_STACK_TEST=1 to run: starts Docker containers and the real API server';

test(
  'startAuthStack serves real auth, provisions a usable account, and frees the port on stop',
  { skip: STACK_TEST_ENABLED ? false : SKIP_REASON, timeout: 300_000 },
  async () => {
    const { port } = resolveE2EApiServer();
    const stack = await startAuthStack({
      log: (line) => {
        if (!line.startsWith('server stdout:'))
          console.log(`[auth-stack] ${line}`);
      },
    });
    try {
      // 401, not 200: auth is mounted and answers, and nobody is signed in yet.
      const session = await fetch(`${stack.apiOrigin}/auth/session`, {
        headers: { Origin: stack.webOrigin },
      });
      assert.equal(session.status, 401);

      // The web origin is the one the server admits: a registration from it is accepted.
      const email = `stack-${randomBytes(6).toString('hex')}@e2e.crystal.test`;
      const register = await fetch(
        `${stack.apiOrigin}/auth/password/register`,
        {
          method: 'POST',
          headers: {
            Origin: stack.webOrigin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ email, displayName: 'E2E stack' }),
        },
      );
      assert.equal(register.status, 200, await register.text());

      // The account the E2E run will use, created the real way: register → mail → confirm.
      // Proven by what it is FOR — a real sign-in that yields a session cookie — rather than
      // by each provisioning step having answered 200.
      const account = await provisionTestAccount(stack);
      const signIn = await fetch(`${stack.apiOrigin}/auth/password/sign-in`, {
        method: 'POST',
        headers: {
          Origin: stack.webOrigin,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: account.email,
          password: account.password,
        }),
      });
      assert.equal(signIn.status, 200);
      await signIn.body?.cancel();
      assert.ok(
        signIn.headers
          .getSetCookie()
          .some((cookie) => cookie.startsWith('crystal_access_token=')),
        'sign-in must set crystal_access_token',
      );

      // A separate product session must see durable completion. Provisioning
      // signed its own session out; no local flag/cache can satisfy this read.
      const nativeSignIn = await fetch(
        `${stack.apiOrigin}/auth/password/sign-in`,
        {
          method: 'POST',
          headers: {
            Origin: E2E_NATIVE_APP_ORIGIN,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(account),
        },
      );
      assert.equal(nativeSignIn.status, 200);
      const nativeSession: unknown = await nativeSignIn.json();
      assert.ok(
        nativeSession !== null &&
          typeof nativeSession === 'object' &&
          'accessToken' in nativeSession &&
          typeof nativeSession.accessToken === 'string',
      );
      const client = createORPCClient<
        ContractRouterClient<typeof onboardingContract>
      >(
        new RPCLink({
          url: `${stack.apiOrigin}/rpc/onboarding`,
          headers: {
            Origin: E2E_NATIVE_APP_ORIGIN,
            Authorization: `Bearer ${nativeSession.accessToken}`,
          },
        }),
      );
      const onboarding = await client.get();
      assert.equal(onboarding.status, 'completed');
      assert.deepEqual(await client.get(), onboarding);
    } finally {
      await stack.stop();
    }

    // Idempotent: a second stop (e.g. an after-hook racing a failure path) is harmless.
    await stack.stop();
    assert.equal(
      await isPortFree(port),
      true,
      `API port ${port} must be free after stop()`,
    );
  },
);
