import {
  productAccessSchema,
  type ProductAccess,
} from '@repo/api-contracts/product-access';
import { grantFullE2EActor } from '../../services/authStack/actorProductAccess.ts';
import { createHarness } from '../index.ts';
import {
  observeOnboardingState,
  parseOnboardingState,
  type OnboardingState,
} from '../../services/nativeRuntime/onboardingState.ts';
import { requireNativeRuntimeCommand } from '../../services/nativeRuntime/runtimeCommands.ts';
import {
  findAllByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../core/accessibility/element.ts';
import { randomUUID } from 'node:crypto';
import { browser } from '@wdio/globals';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import { CONFIRMATION_SUBJECT } from '../../services/authStack/testAccount.ts';
import {
  waitForMessageTo,
  messageLinkForPath,
} from '../../services/authStack/mailpit.ts';
import { teamsUi, TEAMS_TIMEOUT, type TeamsBrowser } from './catalog.ts';
import { scrollOnboardingSkipIntoView } from './onboarding.ts';

export interface AccountCredentials {
  readonly email: string;
  readonly password: string;
}

/** Identity verified during actual confirmation, carried into later account switches. */
export interface ConfirmedE2EAccount extends AccountCredentials {
  readonly userId: string;
}

/** Register and confirm through visible product forms and the actual delivered SMTP link. */
export async function createConfirmedE2EAccount(
  credentials: AccountCredentials,
  driver: TeamsBrowser = browser,
): Promise<ConfirmedE2EAccount> {
  const ui = teamsUi(driver);
  await ui.navigate('/auth/sign-up');
  await ui.screen('Create your Crystal account');
  await ui.fill('Name', credentials.email.split('@')[0]!);
  await ui.fill('Email', credentials.email);
  await ui.click('Create account');
  await ui.screen('Check your inbox');
  const message = await waitForMessageTo({
    mailpitApiOrigin: readE2EAccount().mailpitApiOrigin,
    to: credentials.email,
    subjectIncludes: CONFIRMATION_SUBJECT,
    timeoutMs: TEAMS_TIMEOUT,
  });
  const link = messageLinkForPath(message.text, '/auth/confirm');
  await ui.openLink(link.href);
  await ui.screen('Choose your password');
  await ui.fill('Password', credentials.password);
  await ui.fill('Repeat password', credentials.password);
  await ui.click('Set password');
  const access = await grantConfirmedActorFull(credentials.email, driver);
  await finishE2EOnboarding(driver);
  await ui.screen('Dashboard navigation');
  return { ...credentials, userId: access.userId };
}

/** Same profile, real logout/new session; deliberately preserves IndexedDB and outbox. */
export async function switchE2EAccount(
  credentials: ConfirmedE2EAccount,
  driver: TeamsBrowser = browser,
): Promise<void> {
  if (!credentials.userId)
    throw new Error('Account switch requires a confirmed actor identity');
  const ui = teamsUi(driver);
  await ui.click('Account menu');
  await ui.activate(
    driver.$('//*[@role="menuitem"][normalize-space(.)="Sign out"]'),
  );
  await ui.screen('Welcome to Crystal');
  await ui.fill('Email', credentials.email);
  await ui.fill('Password', credentials.password);
  await ui.click('Sign in');
  await driver.waitUntil(
    async () => {
      const signed = nativeTeamsActor(driver)
        ? (await readNativeTeamsAccess(driver)).userId === credentials.userId
        : await driver.execute(
            async (origin: string, email: string, userId: string) => {
              const response = await fetch(`${origin}/auth/session`, {
                credentials: 'include',
                signal: AbortSignal.timeout(10000),
              });
              if (!response.ok) {
                await response.body?.cancel();
                return false;
              }
              const session = await response.json();
              return (
                typeof session.principal?.email === 'string' &&
                session.principal.email.toLowerCase() === email.toLowerCase() &&
                session.principal.userId === userId
              );
            },
            readE2EAccount().apiOrigin,
            credentials.email,
            credentials.userId,
          );
      return (
        signed &&
        ((await ui.control('Share').isDisplayed()) ||
          (await driver
            .$('[aria-label="Dashboard navigation"]')
            .isDisplayed()) ||
          (await driver.$('[aria-label="Resource access"]').isDisplayed()))
      );
    },
    {
      timeout: TEAMS_TIMEOUT,
      timeoutMsg:
        'Actual signed account must resume its editor, dashboard or server-denied preserved resource intent',
    },
  );
}

/** Optional questionnaire is completed only through the product's public Skip action. */
export async function finishE2EOnboarding(
  driver: TeamsBrowser = browser,
): Promise<void> {
  const native =
    driver === browser && createHarness().automationProfile.id === 'macos-mac2';
  if (native) {
    requireNativeRuntimeCommand(driver, 'crystalActivateMainWindow');
    await driver.crystalActivateMainWindow();
    requireNativeRuntimeCommand(driver, 'crystalObserveOnboardingState');
  }
  const observe = async (): Promise<OnboardingState> => {
    if (native) {
      requireNativeRuntimeCommand(driver, 'crystalObserveOnboardingState');
      return parseOnboardingState(await driver.crystalObserveOnboardingState());
    }
    return parseOnboardingState(await driver.execute(observeOnboardingState));
  };
  let state: OnboardingState = {
    kind: 'onboarding-state',
    dashboard: false,
    question: null,
    skipReady: false,
    skipNeedsScroll: false,
  };
  for (let step = 0; step < 6; step++) {
    await driver.waitUntil(
      async () => {
        state = await observe();
        return state.dashboard || state.skipReady || state.skipNeedsScroll;
      },
      {
        timeout: TEAMS_TIMEOUT,
        timeoutMsg:
          'Onboarding question and public Skip must settle, or dashboard must open',
      },
    );
    if (state.dashboard) return;
    const before = state.question;
    if (state.skipNeedsScroll) {
      await scrollOnboardingSkipIntoView(driver);
      await driver.waitUntil(
        async () => {
          state = await observe();
          return state.dashboard || state.skipReady;
        },
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg:
            'Onboarding Skip must become reachable after explicit scrolling',
        },
      );
      if (state.dashboard) return;
      if (state.question !== before)
        throw new Error('Onboarding question changed while preparing its Skip');
    }
    if (native) await nativeTeamsClick('Skip');
    else await teamsUi(driver).activate(teamsUi(driver).control('Skip'));
    await driver.waitUntil(
      async () => {
        state = await observe();
        return (
          state.dashboard ||
          (state.question !== null && state.question !== before)
        );
      },
      {
        timeout: TEAMS_TIMEOUT,
        timeoutMsg: 'Onboarding Skip must advance or open dashboard',
      },
    );
    if (state.dashboard) return;
  }
  throw new Error(
    'Visible onboarding did not reach dashboard after its public steps',
  );
}

/** Independent scenario owner; every account begins with actual UI logout/registration. */
export async function createTeamsOwner(
  credentials?: AccountCredentials,
): Promise<ConfirmedE2EAccount> {
  const ui = teamsUi();
  await ui.navigate('/');
  await ui.driver.waitUntil(
    async () =>
      (await ui.driver
        .$('[aria-label="Dashboard navigation"]')
        .isDisplayed()) ||
      (await ui.driver
        .$('[aria-label="Get started with Crystal"]')
        .isDisplayed()) ||
      (await ui.driver.$('[aria-label="Welcome to Crystal"]').isDisplayed()),
    { timeout: TEAMS_TIMEOUT },
  );
  if (await ui.driver.$('[aria-label="Welcome to Crystal"]').isDisplayed())
    await signInTeamsAccount(readE2EAccount(), ui.driver);
  await finishE2EOnboarding();
  await ui.click('Account menu');
  await ui.activate(
    ui.driver.$('//*[@role="menuitem"][normalize-space(.)="Sign out"]'),
  );
  // The physical activation can finish before async session revocation. An
  // auth route requested while still authenticated is correctly resumed to '/'.
  await ui.screen('Welcome to Crystal');
  const id = randomUUID();
  return createConfirmedE2EAccount(
    credentials ?? {
      email: `owner-${id}@crystal.test`,
      password: `Pass-${id}`,
    },
  );
}

/** Native integration uses actual native controls/keyboard, not token injection or the auth fixture bridge. */
export async function nativeTeamsClick(name: string): Promise<void> {
  const harness = createHarness();
  await harness.input.clickControl(
    await waitForUniqueByAccessibleName(
      harness.target,
      harness.automationProfile,
      name,
      { timeout: TEAMS_TIMEOUT, roles: ['button', 'menuitem'] },
    ),
  );
}
export async function nativeTeamsVisible(name: string): Promise<boolean> {
  try {
    const harness = createHarness();
    const matches = await findAllByAccessibleName(
      harness.target,
      harness.automationProfile,
      name,
    );
    for (const match of matches) if (await match.isDisplayed()) return true;
    return false;
  } catch {
    return false;
  }
}
export async function finishNativeTeamsOnboarding(): Promise<void> {
  await browser.waitUntil(
    async () =>
      (await nativeTeamsVisible('Dashboard navigation')) ||
      (await nativeTeamsVisible('Get started with Crystal')) ||
      (await nativeTeamsVisible('Go to dashboard')),
    { timeout: TEAMS_TIMEOUT },
  );
  if (await nativeTeamsVisible('Dashboard navigation')) return;
  // Already-onboarded editor actors return through their actual public control.
  if (await nativeTeamsVisible('Go to dashboard'))
    await nativeTeamsClick('Go to dashboard');
  if (await nativeTeamsVisible('Dashboard navigation')) return;
  // The questionnaire needs the same question retirement and physical-settle
  // observations as registration, rather than repeated clicks on its shell.
  await finishE2EOnboarding();
}
export async function signInNativeTeams(
  credentials: AccountCredentials,
): Promise<void> {
  const h = createHarness();
  for (const [name, value] of [
    ['Email', credentials.email],
    ['Password', credentials.password],
  ]) {
    const input = await waitForUniqueByAccessibleName(
      h.target,
      h.automationProfile,
      name!,
      { timeout: TEAMS_TIMEOUT },
    );
    await h.input.clickControl(input, { mustBeAimed: 'takes-focus' });
    await h.input.keyboard.type(value!);
  }
  await nativeTeamsClick('Sign in');
  await finishNativeTeamsOnboarding();
}

/** Visible password login in another isolated browser; no injected cookie/token setup. */
export async function signInTeamsAccount(
  credentials: AccountCredentials,
  driver: TeamsBrowser,
): Promise<void> {
  const ui = teamsUi(driver);
  await ui.navigate('/auth/sign-in');
  await ui.screen('Welcome to Crystal');
  await ui.fill('Email', credentials.email);
  await ui.fill('Password', credentials.password);
  await ui.click('Sign in');
  await finishE2EOnboarding(driver);
}

function nativeTeamsActor(driver: TeamsBrowser): boolean {
  return driver === browser && createHarness().target.os === 'macos';
}

/** The product has already authenticated this snapshot through its host's own carrier. */
async function readNativeTeamsAccess(
  driver: TeamsBrowser,
): Promise<ProductAccess> {
  requireNativeRuntimeCommand(driver, 'crystalReadAccessibleControlValue');
  let access: ProductAccess | undefined;
  await driver.waitUntil(
    async () => {
      const output =
        await driver.crystalReadAccessibleControlValue('E2E product access');
      const value: unknown = JSON.parse(output.value);
      if (
        typeof value !== 'object' ||
        value === null ||
        !('offline' in value) ||
        value.offline !== false ||
        !('access' in value)
      )
        return false;
      const verified = productAccessSchema.parse(value.access);
      if (
        !('userId' in value) ||
        value.userId !== verified.userId ||
        !('edition' in value) ||
        value.edition !== verified.edition
      )
        throw new Error(
          'Native Teams identity summary disagrees with verified access',
        );
      access = verified;
      return true;
    },
    {
      timeout: TEAMS_TIMEOUT,
      timeoutMsg: 'Native Teams actor must have verified online product access',
    },
  );
  if (!access) throw new Error('Native Teams verified access disappeared');
  return access;
}

async function readNativeTeamsActor(
  email: string,
  driver: TeamsBrowser,
): Promise<ProductAccess> {
  const ui = teamsUi(driver);
  const before = await readNativeTeamsAccess(driver);
  await ui.click('Account menu');
  try {
    await driver.waitUntil(
      async () => {
        const candidates = await driver
          .$$('//*[@role="menu"]//p[@title]')
          .getElements();
        const visible = [];
        for (const candidate of candidates)
          if (await candidate.isDisplayed()) visible.push(candidate);
        if (visible.length !== 1) return false;
        const title = await visible[0]!.getAttribute('title');
        const text = await visible[0]!.getText();
        return (
          title?.toLowerCase() === email.toLowerCase() &&
          text.trim().toLowerCase() === email.toLowerCase()
        );
      },
      {
        timeout: TEAMS_TIMEOUT,
        timeoutMsg:
          'The public Account menu must identify the confirmed mailbox',
      },
    );
  } finally {
    await ui.press('Escape');
  }
  const after = await readNativeTeamsAccess(driver);
  if (after.userId !== before.userId)
    throw new Error('Teams account changed while verifying its mailbox');
  return after;
}

/** Match the actual authenticated mailbox before granting this throwaway actor. */
export async function grantConfirmedActorFull(
  email: string,
  driver: TeamsBrowser = browser,
): Promise<ProductAccess> {
  const native = nativeTeamsActor(driver);
  let access: ProductAccess;
  if (native) access = await readNativeTeamsActor(email, driver);
  else {
    let observed: unknown;
    await driver.waitUntil(
      async () => {
        observed = await driver.execute(
          async (origin: string, email: string) => {
            const response = await fetch(`${origin}/auth/session`, {
              credentials: 'include',
            });
            if (!response.ok) return null;
            const session = await response.json();
            if (session.principal?.email?.toLowerCase() !== email.toLowerCase())
              return null;
            const granted = await fetch(`${origin}/auth/product-access`, {
              credentials: 'include',
            });
            if (!granted.ok) return null;
            const access = await granted.json();
            return access.userId === session.principal.userId ? access : null;
          },
          readE2EAccount().apiOrigin,
          email,
        );
        return observed !== null;
      },
      {
        timeout: TEAMS_TIMEOUT,
        timeoutMsg: 'The confirmed actor must own its actual session',
      },
    );
    access = productAccessSchema.parse(observed);
  }
  const granted = await grantFullE2EActor(access);
  if (native) {
    requireNativeRuntimeCommand(driver, 'crystalActivateAccessibleControl');
    await driver.crystalActivateAccessibleControl({
      controlName: 'Revalidate E2E product access',
      textInput: null,
    });
    await driver.waitUntil(
      async () => {
        const current = await readNativeTeamsAccess(driver);
        return (
          current.userId === granted.userId &&
          current.edition === 'pro' &&
          BigInt(current.revision) >= BigInt(granted.revision)
        );
      },
      {
        timeout: TEAMS_TIMEOUT,
        timeoutMsg:
          'The same native actor must receive its actual server grant',
      },
    );
  } else await driver.execute(() => window.dispatchEvent(new Event('focus')));
  return granted;
}
