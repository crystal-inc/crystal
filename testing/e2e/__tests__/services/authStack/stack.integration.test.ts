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
      documentTransportFault: true,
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
      assert.ok(stack.documentTransportFault);
      assert.notEqual(stack.documentTransportFault.backendPort, port);
      assert.equal(
        (await fetch(`${stack.apiOrigin}/__e2e/native-handoff-preflight`))
          .status,
        404,
      );
      assert.equal(
        process.env.CRYSTAL_E2E_DOCUMENT_FAULT_ORIGIN,
        stack.documentTransportFault.controlOrigin,
      );
      assert.equal(
        process.env.CRYSTAL_E2E_DOCUMENT_FAULT_KEY,
        stack.documentTransportFault.capabilityKey,
      );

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
      assert.equal(signIn.status, 200, await signIn.text());
      const jar = signIn.headers
        .getSetCookie()
        .map((cookie) => cookie.split(';')[0])
        .join('; ');
      const authenticated = await fetch(`${stack.apiOrigin}/auth/session`, {
        headers: { Origin: stack.webOrigin, Cookie: jar },
      });
      assert.equal(authenticated.status, 200);
      const payload = (await authenticated.json()) as {
        csrfToken: string;
        principal: { userId: string };
      };
      const onboardingResponse = await fetch(
        `${stack.apiOrigin}/rpc/onboarding/get`,
        {
          method: 'POST',
          headers: {
            Origin: stack.webOrigin,
            Cookie: jar,
            'Content-Type': 'application/json',
            'x-crystal-csrf': payload.csrfToken,
          },
          body: JSON.stringify({ json: null }),
        },
      );
      assert.equal(
        onboardingResponse.status,
        200,
        'actual account onboarding RPC must resolve its production module',
      );
      const bootstrap = await fetch(
        `${stack.apiOrigin}/rpc/catalog/bootstrap`,
        {
          method: 'POST',
          headers: {
            Origin: stack.webOrigin,
            Cookie: jar,
            'x-crystal-csrf': payload.csrfToken,
          },
        },
      );
      assert.equal(bootstrap.status, 200);
      const raw = (await bootstrap.json()) as {
        capabilities: { catalog: number };
        bootstrapIds: { userId: string };
      };
      assert.equal(raw.capabilities.catalog, 1);
      assert.equal(raw.bootstrapIds.userId, payload.principal.userId);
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
    assert.equal(process.env.CRYSTAL_E2E_DOCUMENT_FAULT_ORIGIN, undefined);
    assert.equal(process.env.CRYSTAL_E2E_DOCUMENT_FAULT_KEY, undefined);
    assert.equal(
      await isPortFree(port),
      true,
      `API port ${port} must be free after stop()`,
    );
  },
);

test(
  'Teams local stack returns the actual raw V2 catalog bootstrap for its verified principal',
  { skip: STACK_TEST_ENABLED ? false : SKIP_REASON, timeout: 300_000 },
  async () => {
    const stack = await startAuthStack({
      teams: true,
      localOidc: true,
      nativeProvider: true,
      documentTransportFault: true,
    });
    try {
      const preflight = await fetch(
        `${stack.apiOrigin}/__e2e/native-handoff-preflight`,
      );
      assert.equal(preflight.status, 200);
      assert.match(
        preflight.headers.get('content-security-policy')!,
        /script-src 'none'/,
      );
      assert.match(await preflight.text(), /Benign native handoff preflight/);
      const account = await provisionTestAccount(stack);
      const signed = await fetch(`${stack.apiOrigin}/auth/password/sign-in`, {
        method: 'POST',
        headers: {
          Origin: stack.webOrigin,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(account),
      });
      assert.equal(signed.status, 200);
      const jar = signed.headers
        .getSetCookie()
        .map((cookie) => cookie.split(';')[0])
        .join('; ');
      const session = (await (
        await fetch(`${stack.apiOrigin}/auth/session`, {
          headers: { Origin: stack.webOrigin, Cookie: jar },
        })
      ).json()) as { csrfToken: string; principal: { userId: string } };
      const response = await fetch(`${stack.apiOrigin}/rpc/catalog/bootstrap`, {
        method: 'POST',
        headers: {
          Origin: stack.webOrigin,
          Cookie: jar,
          'x-crystal-csrf': session.csrfToken,
        },
      });
      assert.equal(response.status, 200);
      const raw = (await response.json()) as {
        capabilities: { catalog: number; teamsEnabled: boolean };
        userId: string;
      };
      assert.deepEqual(raw.capabilities, { catalog: 2, teamsEnabled: true });
      assert.equal(raw.userId, session.principal.userId);
      assert.equal('json' in raw, false);
      assert.equal(
        stack.localOidc!.redirectUri,
        `${stack.apiOrigin}/auth/oidc/local/callback`,
      );
      const headers = {
        Origin: stack.webOrigin,
        Cookie: jar,
        'content-type': 'application/json',
        'x-crystal-csrf': session.csrfToken,
      };
      const id = randomBytes(16).toString('hex');
      const created = await fetch(
        `${stack.apiOrigin}/rpc/catalog/workspaces/create`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            json: {
              id,
              name: 'Proxy real stack owned draft',
              location: { kind: 'draft' },
              idempotencyKey: randomBytes(16).toString('hex'),
            },
          }),
        },
      );
      assert.equal(created.status, 200, await created.clone().text());
      const record = (await created.json()).json;
      assert.equal(record.id, id);
      assert.deepEqual(record.location, {
        kind: 'draft',
        userId: session.principal.userId,
      });
      const ticket = await fetch(
        `${stack.apiOrigin}/rpc/documents/${id}/uploads/seed`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ byteLength: 2, sha256: 'a'.repeat(64) }),
        },
      );
      assert.equal(ticket.status, 200, await ticket.clone().text());
      const upload = (await ticket.json()) as { url: string };
      assert.ok(upload.url.startsWith('/rpc/uploads/'));
      assert.equal(
        new URL(upload.url, stack.apiOrigin).origin,
        stack.apiOrigin,
      );
      assert.ok(stack.documentTransportFault);
      assert.notEqual(
        stack.documentTransportFault.backendPort,
        new URL(stack.apiOrigin).port,
      );
    } finally {
      await stack.stop();
    }
  },
);
