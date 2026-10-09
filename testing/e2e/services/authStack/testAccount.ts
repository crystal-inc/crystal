/**
 * Creates the E2E run's account the way a person would: register (email + name, no password),
 * open the mailed confirmation link, choose a password on confirm. There is no server-side
 * shortcut for this on purpose — the run signs in only with an account the real flow produced.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import { confirmTokenFromMessage, waitForMessageTo } from './mailpit.ts';
import { AUTH_CONFIRM_PAGE_PATH } from './serverEnv.ts';
import type { RunningAuthStack } from './stack.ts';

export interface E2ETestAccount {
  readonly email: string;
  readonly password: string;
}

// The subject apps/server's confirmation-mail.ts sends.
export const CONFIRMATION_SUBJECT = 'Confirm your email address';
const CONFIRMATION_MAIL_TIMEOUT_MS = 30_000;

async function postJson(
  stack: RunningAuthStack,
  path: string,
  body: Readonly<Record<string, string>>,
): Promise<void> {
  const response = await fetch(`${stack.apiOrigin}${path}`, {
    method: 'POST',
    // The password routes accept only the exact web origin, as they would from the browser.
    headers: { Origin: stack.webOrigin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.status !== 200) {
    throw new Error(
      `POST ${path} for the E2E account answered HTTP ${response.status}: ${await response.text()}`,
    );
  }
  await response.body?.cancel();
}

export async function provisionTestAccount(
  stack: RunningAuthStack,
): Promise<E2ETestAccount> {
  // Fresh per run and never written anywhere: nothing in the repo can sign in as this account.
  const email = `e2e-${randomUUID()}@crystal.test`;
  const password = randomBytes(24).toString('base64url');

  await postJson(stack, '/auth/password/register', {
    email,
    displayName: 'E2E',
  });

  const message = await waitForMessageTo({
    mailpitApiOrigin: stack.mailpitApiOrigin,
    to: email,
    subjectIncludes: CONFIRMATION_SUBJECT,
    timeoutMs: CONFIRMATION_MAIL_TIMEOUT_MS,
  });
  const token = confirmTokenFromMessage(message.text, AUTH_CONFIRM_PAGE_PATH);
  if (token === null) {
    throw new Error(
      `The confirmation mail to ${email} has no single ${AUTH_CONFIRM_PAGE_PATH} link with a token:\n${message.text}`,
    );
  }

  await postJson(stack, '/auth/password/confirm', { token, password });
  stack.localOidc?.setConfirmedEmail(email);
  return { email, password };
}
