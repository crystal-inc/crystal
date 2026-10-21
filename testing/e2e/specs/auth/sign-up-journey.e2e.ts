import { randomUUID } from 'node:crypto';

import { $, browser, expect } from '@wdio/globals';

import { readE2EAccount } from '../../config/e2eAccount.ts';
import { signInPage } from '../../harness/core/lifecycle/signIn.ts';
import { skipPendingAccountOnboarding } from '../../harness/core/lifecycle/onboarding.ts';
import { createHarness } from '../../harness/index.ts';
import { teamsUi } from '../../harness/teams/catalog.ts';
import {
  AUTH_CONFIRM_PAGE_PATH,
  CONFIRMATION_SUBJECT,
  confirmTokenFromMessage,
  waitForMessageTo,
} from '../../services/authStack/index.ts';

const MAIL_TIMEOUT_MS = 30_000;
const SCREEN_TIMEOUT_MS = 15_000;

/** XPath string literal; the names below never carry both quote kinds. */
function literal(text: string): string {
  return text.includes("'") ? `"${text}"` : `'${text}'`;
}

/** A page or section, found by its landmark's accessible name. */
function screen(name: string) {
  return $(`//*[self::main or self::section][@aria-label=${literal(name)}]`);
}

/** Use the same accessible button contract as the shared product journeys. */
function button(name: string) {
  return teamsUi().control(name);
}

/** Auth wraps labels; Settings associates them with `for`. Both are public labels. */
function field(label: string) {
  return teamsUi().field(label);
}

function accountEmail(email: string) {
  return $(`//*[@role='menu']//*[@title=${literal(email)}]`);
}

const PRODUCT_NAVIGATION = '//nav[@aria-label="Dashboard navigation"]';

async function waitForProduct(): Promise<void> {
  const harness = createHarness();
  await skipPendingAccountOnboarding(
    harness.target,
    harness.automationProfile,
    harness.input,
  );
  await $(PRODUCT_NAVIGATION).waitForDisplayed({ timeout: SCREEN_TIMEOUT_MS });
}

async function type(label: string, value: string): Promise<void> {
  const input = field(label);
  await input.waitForDisplayed({ timeout: SCREEN_TIMEOUT_MS });
  await input.click();
  // Keystrokes rather than a programmatic clear: a controlled React input only learns about
  // an edit through its input events, and WebDriver's clear does not fire them.
  const current = String(await input.getValue());
  if (current.length > 0) {
    await browser.keys(
      Array.from({ length: current.length }, () => 'Backspace'),
    );
  }
  await input.addValue(value);
}

describe('auth sign-up journey', () => {
  after(async () => {
    // Specs in this worker share the browser, and every other one relies on the run's
    // account being signed in — which this spec replaced with its own account on purpose.
    // In `after`, so a red journey does not also sign every later spec out.
    await browser.deleteCookies();
    await signInPage(readE2EAccount());
  });

  it('takes a new account from sign-up to sign-out through the UI', async () => {
    const { mailpitApiOrigin } = readE2EAccount();
    // Fresh per run: sign-up answers a taken address exactly like a new one, so reusing an
    // address would pass step one and then wait for a mail that is never sent.
    const email = `journey-${randomUUID()}@crystal.test`;
    const password = `journey-${randomUUID()}`;

    // The worker signed the page in with the run's account; this journey is a visitor
    // who has never had one.
    await browser.deleteCookies();

    await browser.url('/auth/sign-up');
    await screen('Create your Crystal account').waitForDisplayed({
      timeout: SCREEN_TIMEOUT_MS,
    });
    await type('Name', 'Journey Tester');
    await type('Email', email);
    await button('Create account').click();
    await screen('Check your inbox').waitForDisplayed({
      timeout: SCREEN_TIMEOUT_MS,
    });

    // The password is chosen through the link the server actually mailed, never a token
    // read from anywhere else: that link is the only proof of owning the mailbox.
    const message = await waitForMessageTo({
      mailpitApiOrigin,
      to: email,
      subjectIncludes: CONFIRMATION_SUBJECT,
      timeoutMs: MAIL_TIMEOUT_MS,
    });
    const token = confirmTokenFromMessage(message.text, AUTH_CONFIRM_PAGE_PATH);
    expect(token).not.toBeNull();
    await browser.url(
      `${AUTH_CONFIRM_PAGE_PATH}?token=${encodeURIComponent(token ?? '')}`,
    );
    await screen('Choose your password').waitForDisplayed({
      timeout: SCREEN_TIMEOUT_MS,
    });
    await type('Password', password);
    await type('Repeat password', password);
    await button('Set password').click();
    await waitForProduct();
    // The product is drawn for THIS account, not for a session left over from the worker.
    await button('Account menu').click();
    await expect(accountEmail(email)).toHaveText(email);

    // Profile: the name given at sign-up is there, and a changed one survives a reload —
    // it was stored by the server, not held by the form.
    await createHarness().editor.contextMenu.select(['Settings']);
    await screen('Profile').waitForDisplayed({ timeout: SCREEN_TIMEOUT_MS });
    await expect(field('Display name')).toHaveValue('Journey Tester');
    await type('Display name', 'Renamed Tester');
    await button('Save changes').click();
    await $(
      `//*[@role='status'][normalize-space(.)='Changes saved.']`,
    ).waitForDisplayed({
      timeout: SCREEN_TIMEOUT_MS,
    });
    await browser.refresh();
    await screen('Profile').waitForDisplayed({ timeout: SCREEN_TIMEOUT_MS });
    await field('Display name').waitForDisplayed({
      timeout: SCREEN_TIMEOUT_MS,
    });
    await expect(field('Display name')).toHaveValue('Renamed Tester');

    // Sign out ends the session, and the boundary draws sign-in in its place; the password
    // chosen on the confirmation page is the one that opens the product again.
    await button('Back').click();
    await waitForProduct();
    await button('Account menu').click();
    await createHarness().editor.contextMenu.select(['Sign out']);
    await screen('Welcome to Crystal').waitForDisplayed({
      timeout: SCREEN_TIMEOUT_MS,
    });
    await type('Email', email);
    await type('Password', password);
    await button('Sign in').click();
    await waitForProduct();
    await button('Account menu').click();
    await expect(accountEmail(email)).toHaveText(email);
  });
});
