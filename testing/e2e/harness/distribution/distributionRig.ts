import { browser } from '@wdio/globals';
import { createHarness } from '../index.ts';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import {
  signInThroughProduct,
  signOutThroughProduct,
  waitForProductAuthReady,
} from '../core/lifecycle/productAuth.ts';
import { waitUntil } from '../core/wait.ts';
import {
  findAllElements,
  waitForUniqueByAccessibleName,
} from '../core/accessibility/element.ts';
import {
  DISTRIBUTION_ORIGIN_ENV,
  DISTRIBUTION_KEY_ENV,
} from '../../services/authStack/distributionControl.ts';

interface Account {
  email: string;
  password: string;
  userId: string;
  edition: 'local' | 'full';
  revision: string;
}
interface Access {
  edition: 'local' | 'full';
  userId: string;
  offline: boolean;
  ai: boolean;
  cloud: boolean;
  localLibrary: boolean;
  requiresNative: boolean;
}
interface RequestClass {
  id: number;
  method: string;
  path: string;
}
function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw Error('Invalid distribution fixture response');
  return value as Record<string, unknown>;
}
const productPath = (path: string) =>
  !/^\/(?:auth(?:\/|$)|app-updates(?:\/|$)|health(?:\/|$))/.test(path);

/** Browser-only acceptance. It never starts or controls a native application. */
export function createDistributionRig() {
  const harness = createHarness(),
    accounts = new Map<string, Account>();
  if (harness.target.os !== 'web')
    throw Error('Distribution acceptance requires the headless browser target');
  let current: Account | undefined,
    cursor = 0,
    startupCursor: number | undefined;
  const control = async (path: string, body?: unknown) => {
    const origin = process.env[DISTRIBUTION_ORIGIN_ENV],
      key = process.env[DISTRIBUTION_KEY_ENV];
    if (!origin || new URL(origin).hostname !== '127.0.0.1' || !key)
      throw Error('An owned distribution operator is required');
    const response = await fetch(origin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok)
      throw Error(
        `Owned test operator ${path.split('?')[0]} answered ${response.status}`,
      );
    return response.json() as Promise<unknown>;
  };
  const activate = async (
    name: string,
    input?: { name: string; value: string },
  ) =>
    browser.execute(
      (label, field) => {
        if (field) {
          const element = document.querySelector(
            `[aria-label=${JSON.stringify(field.name)}]`,
          );
          if (!(element instanceof HTMLInputElement))
            throw Error('Missing fixture input');
          element.value = field.value;
        }
        const element = document.querySelector(
          `[aria-label=${JSON.stringify(label)}]`,
        );
        if (!(element instanceof HTMLElement))
          throw Error('Missing fixture control');
        element.click();
      },
      name,
      input ?? null,
    );
  const readInput = async (name: string) =>
    browser.execute((label) => {
      const input = document.querySelector(
        `[aria-label=${JSON.stringify(label)}]`,
      );
      if (!(input instanceof HTMLInputElement))
        throw Error('Missing fixture output');
      return input.value;
    }, name);
  const accessSurface = async () =>
    JSON.parse(await readInput('E2E product access')) as Access;
  const command = async <T>(input: Record<string, unknown>): Promise<T> => {
    let before = 0;
    await waitUntil(
      async () => {
        try {
          before = Number(
            object(JSON.parse(await readInput('E2E distribution status'))).id,
          );
          return true;
        } catch {
          return false;
        }
      },
      { description: 'the application distribution fixture', timeout: 30000 },
    );
    await activate('Run E2E distribution command', {
      name: 'E2E distribution command',
      value: JSON.stringify(input),
    });
    let result: Record<string, unknown> | undefined;
    await waitUntil(
      async () => {
        result = object(JSON.parse(await readInput('E2E distribution status')));
        return Number(result.id) > before && result.state !== 'running';
      },
      {
        description: `the product ${String(input.action)} operation`,
        timeout: 60000,
      },
    );
    if (result?.state !== 'succeeded')
      throw Error(
        `Product fixture ${String(input.action)} failed: ${String(result?.error)}`,
      );
    return result.value as T;
  };
  const click = async (name: string) =>
    harness.input.clickControl(
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        name,
        { timeout: 30000 },
      ),
    );
  return {
    target: harness.target,
    async useEdition(edition: 'local' | 'full') {
      let account = accounts.get(edition);
      if (!account) {
        account = (await control('/provision', { edition })) as Account;
        accounts.set(edition, account);
      }
      const auth = await waitForProductAuthReady(harness.target);
      await control('/network', { available: true });
      if (auth.session === 'authenticated')
        await signOutThroughProduct(harness.target);
      await activate('Reset E2E auth transport');
      startupCursor = Number(object(await control('/requests?after=0')).cursor);
      await signInThroughProduct(harness.target, account);
      current = account;
      await waitUntil(
        async () => {
          try {
            const access = await accessSurface();
            return (
              access.userId === account.userId &&
              access.edition === account.edition
            );
          } catch {
            return false;
          }
        },
        { description: `verified ${edition} product access`, timeout: 30000 },
      );
    },
    async startRecording() {
      if (current?.edition === 'local' && startupCursor !== undefined) {
        cursor = startupCursor;
        startupCursor = undefined;
      } else {
        cursor = Number(object(await control('/requests?after=0')).cursor);
        await activate('Reset E2E transport recording');
      }
    },
    async productRequests() {
      const result = object(await control(`/requests?after=${cursor}`));
      if (result.truncated) throw Error('Request recording overflowed');
      return (result.requests as RequestClass[]).filter((entry) =>
        productPath(entry.path),
      );
    },
    async browserProductRequests() {
      await activate('Read E2E transport recording');
      const result = object(
        JSON.parse(await readInput('E2E transport recording')),
      );
      if (result.overflow)
        throw Error('Browser transport recording overflowed');
      return (
        result.requests as { origin: string; method: string; path: string }[]
      ).filter(
        (entry) =>
          new URL(entry.origin.replace(/^ws/, 'http')).origin ===
            new URL(readE2EAccount().apiOrigin).origin &&
          productPath(entry.path),
      );
    },
    accessSurface,
    async grant(edition: 'local' | 'full') {
      if (!current) throw Error('No test account');
      const next = object(
        await control('/access', {
          userId: current.userId,
          edition,
          revision: current.revision,
        }),
      );
      current = { ...current, edition, revision: String(next.revision) };
      await activate('Revalidate E2E product access');
      await waitUntil(async () => (await accessSurface()).edition === edition, {
        description: `the live ${edition} grant`,
        timeout: 30000,
      });
    },
    async cloudAndAgent() {
      await harness.app.prepareScenario('empty');
      await harness.editor.setPanels('open');
      await click('New task');
      const asks = await findAllElements<WebdriverIO.Element>(
        browser,
        'section[aria-label="AI conversation"] textarea[aria-label="Ask AI"]',
      );
      if (asks.length !== 1)
        throw Error('Expected the single conversation composer');
      await harness.input.clickControl(asks[0]!);
      await harness.input.keyboard.type('Add a card');
      const sends = await findAllElements<WebdriverIO.Element>(
        browser,
        'section[aria-label="AI conversation"] button[aria-label="Send"]',
      );
      if (sends.length !== 1)
        throw Error('Expected the single conversation send control');
      await harness.input.clickControl(sends[0]!);
      await waitUntil(
        async () => {
          const chat = await waitForUniqueByAccessibleName(
            harness.target,
            harness.automationProfile,
            'AI conversation',
          );
          return (await chat.getText()).includes(
            'Done — I added the Agent Hero card.',
          );
        },
        { description: 'the completed scripted agent answer', timeout: 60000 },
      );
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Undo turn',
        { timeout: 60000 },
      );
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Main layers',
        { timeout: 30000 },
      );
      await harness.editor.selectLayerPath(['Agent Hero', 'Agent Card']);
      await harness.editor.waitForSelectedNames(['Agent Card']);
      const url = await browser.getUrl();
      await browser.refresh();
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Main layers',
        { timeout: 30000 },
      );
      await harness.editor.selectLayerPath(['Agent Hero', 'Agent Card']);
      await harness.editor.waitForSelectedNames(['Agent Card']);
      const workspaceId = /\/editor\/([^/?]+)/.exec(new URL(url).pathname)?.[1];
      if (!workspaceId) throw Error('No actual cloud document route');
      let proof: { headSeq: number; agentFrame: string | null } | undefined;
      await waitUntil(
        async () => {
          proof = await command<{ headSeq: number; agentFrame: string | null }>(
            { action: 'cloud-proof', workspaceId },
          );
          return proof.agentFrame === 'Agent Hero';
        },
        {
          description: 'the agent result in the canonical server document',
          timeout: 60000,
        },
      );
      return {
        cloudReopened: (await browser.getUrl()) === url && proof!.headSeq > 0,
        agentFrame: proof!.agentFrame,
      };
    },
    async restoreAccount() {
      await control('/network', { available: true });
      if (
        (await waitForProductAuthReady(harness.target)).session ===
        'authenticated'
      )
        await signOutThroughProduct(harness.target);
      await signInThroughProduct(harness.target, readE2EAccount());
    },
  };
}
