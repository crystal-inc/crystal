import { productAccessSchema } from '@repo/api-contracts/product-access';
/**
 * Creates the E2E run's account the way a person would: register (email + name, no password),
 * open the mailed confirmation link, choose a password on confirm. There is no server-side
 * shortcut for this on purpose: the run signs in only with an account the real flow produced.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import type { ContractRouterClient } from '@orpc/contract';
import { onboardingContract } from '@repo/api-contracts/onboarding';

import { confirmTokenFromMessage, waitForMessageTo } from './mailpit.ts';
import { AUTH_CONFIRM_PAGE_PATH, E2E_NATIVE_APP_ORIGIN } from './serverEnv.ts';
import type { RunningAuthStack } from './stack.ts';

export interface E2ETestAccount {
  readonly email: string;
  readonly password: string;
  readonly userId?: string;
  readonly edition?: 'free' | 'pro';
  readonly revision?: string;
}

// The subject apps/server's confirmation-mail.ts sends.
export const CONFIRMATION_SUBJECT = 'Confirm your email for Crystal';
const CONFIRMATION_MAIL_TIMEOUT_MS = 30_000;

async function postJson(
  stack: RunningAuthStack,
  path: string,
  body: Readonly<Record<string, string>>,
  origin = stack.webOrigin,
): Promise<Response> {
  const response = await fetch(`${stack.apiOrigin}${path}`, {
    method: 'POST',
    headers: { Origin: origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(
      `POST ${path} for the E2E account answered HTTP ${response.status}`,
    );
  }
  return response;
}

export async function provisionTestAccount(
  stack: RunningAuthStack,
  options: {
    edition: 'free' | 'pro';
    /** Defaults to Pro only; a Free run that opens the editor asks for it. */
    completeOnboarding?: boolean;
  } = { edition: 'pro' },
): Promise<E2ETestAccount> {
  // Fresh per run and never written anywhere: nothing in the repo can sign in as this account.
  const email = `e2e-${randomUUID()}@crystal.test`;
  const password = randomBytes(24).toString('base64url');

  const registration = await postJson(stack, '/auth/password/register', {
    email,
    displayName: 'E2E',
  });
  await registration.body?.cancel();

  const message = await waitForMessageTo({
    mailpitApiOrigin: stack.mailpitApiOrigin,
    to: email,
    subjectIncludes: CONFIRMATION_SUBJECT,
    timeoutMs: CONFIRMATION_MAIL_TIMEOUT_MS,
  });
  const token = confirmTokenFromMessage(message.text, AUTH_CONFIRM_PAGE_PATH);
  if (token === null) {
    throw new Error(
      `The confirmation mail to ${email} has no single ${AUTH_CONFIRM_PAGE_PATH} link with a token`,
    );
  }

  const confirmation = await postJson(
    stack,
    '/auth/password/confirm',
    { token, password },
    E2E_NATIVE_APP_ORIGIN,
  );
  stack.localOidc?.setConfirmedEmail(email);
  const session: unknown = await confirmation.json();
  if (
    session === null ||
    typeof session !== 'object' ||
    !('accessToken' in session) ||
    typeof session.accessToken !== 'string'
  ) {
    throw new Error('E2E account confirmation did not return a native session');
  }
  const headers = {
    Origin: E2E_NATIVE_APP_ORIGIN,
    Authorization: `Bearer ${session.accessToken}`,
  };
  let access = productAccessSchema.parse(
    await (
      await fetch(`${stack.apiOrigin}/auth/product-access`, { headers })
    ).json(),
  );
  if (access.edition !== options.edition) {
    if (!stack.setProductEdition)
      throw Error(
        'An isolated operator is required for explicit E2E product editions',
      );
    access = await stack.setProductEdition(
      access.userId,
      options.edition,
      access.revision,
    );
  }
  const client = createORPCClient<
    ContractRouterClient<typeof onboardingContract>
  >(new RPCLink({ url: `${stack.apiOrigin}/rpc/onboarding`, headers }));
  try {
    // Prepare the account once through the real account API. Scene/storage
    // resets never clear server completion, and editor specs do not replay UI
    // questions that they are not testing. No local completion flag or DB write.
    if (options.completeOnboarding ?? options.edition === 'pro') {
      const state = await client.get();
      if (state.status === 'pending') {
        const completed = await client.complete({
          version: state.version,
          answers: state.answers,
        });
        if (completed.status !== 'completed') {
          throw new Error(
            'E2E account onboarding completion was not acknowledged',
          );
        }
      }
    }
  } finally {
    // Provisioning needs no kept session; the app still signs itself in through
    // its own auth path, then owns its ordinary cookie/Keychain lifecycle.
    const signOut = await fetch(`${stack.apiOrigin}/auth/native/sign-out`, {
      method: 'POST',
      headers,
    });
    if (signOut.status !== 204) {
      // eslint-disable-next-line no-unsafe-finally -- An account left signed in spoils the run.
      throw new Error(
        `E2E provisioning sign-out answered HTTP ${signOut.status}`,
      );
    }
  }
  return {
    email,
    password,
    userId: access.userId,
    edition: access.edition,
    revision: access.revision,
  };
}
