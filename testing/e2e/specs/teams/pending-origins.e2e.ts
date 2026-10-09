import { createHash, randomUUID } from 'node:crypto';
import { browser, expect } from '@wdio/globals';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import {
  createTeamsOwner,
  createConfirmedE2EAccount,
  signInTeamsAccount,
  switchE2EAccount,
} from '../../harness/teams/accounts.ts';
import {
  teamsUi,
  openTeamsBrowser,
  createTeamsRectangle,
  freezeTeamsDocumentTransport,
  readPendingWorkspaceOperations,
  waitForCanonicalWorkspace,
  TEAMS_TIMEOUT,
  type TeamsBrowser,
} from '../../harness/teams/catalog.ts';

async function principal() {
  return browser.execute(async (origin) => {
    const response = await fetch(`${origin}/auth/session`, {
      credentials: 'include',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok)
      throw new Error(`Pending actor session HTTP ${response.status}`);
    const value = await response.json();
    if (!value.principal?.userId || !value.principal?.sessionId)
      throw new Error('Pending actor requires actual authenticated principal');
    const hash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(value.principal.sessionId),
    );
    return {
      userId: value.principal.userId as string,
      sidHash: Array.from(new Uint8Array(hash), (n) =>
        n.toString(16).padStart(2, '0'),
      ).join(''),
    };
  }, readE2EAccount().apiOrigin);
}
async function retained(workspaceId: string) {
  let operations: Awaited<ReturnType<typeof readPendingWorkspaceOperations>> =
    [];
  await browser.waitUntil(
    async () => {
      operations = await readPendingWorkspaceOperations(browser, workspaceId);
      return operations.length > 0;
    },
    {
      timeout: TEAMS_TIMEOUT,
      timeoutMsg:
        'Actual failed delivery must retain frozen bytes in the original outbox',
    },
  );
  if (process.env.CRYSTAL_E2E_PENDING_DIAGNOSTIC === 'true')
    console.log(
      '[Teams actual retained outbox metadata]',
      JSON.stringify(operations),
    );
  expect(
    operations.every(
      (record) =>
        record.byteLength > 0 &&
        (record.sha256 === null ||
          record.sha256 === record.actualBytesSha256) &&
        Number.isSafeInteger(record.sequence) &&
        record.legacy === false &&
        record.origin !== null,
    ),
  ).toBe(true);
  return operations.sort((a, b) => a.sequence! - b.sequence!);
}
function immutable(
  records: Awaited<ReturnType<typeof readPendingWorkspaceOperations>>,
) {
  return [...records].sort((a, b) => a.sequence! - b.sequence!);
}
async function retainedOriginals(
  workspaceId: string,
  original: Awaited<ReturnType<typeof readPendingWorkspaceOperations>>,
) {
  const all = await retained(workspaceId),
    ids = new Set(original.map((record) => record.operationId));
  expect(
    all.slice(0, original.length).map((record) => record.operationId),
  ).toEqual(original.map((record) => record.operationId));
  const originals = all.filter((record) => ids.has(record.operationId));
  expect(originals.length).toBe(original.length);
  return originals;
}
async function captureFreshPending(
  workspaceId: string,
  original: Awaited<ReturnType<typeof readPendingWorkspaceOperations>>,
  expected: { sidHash: string; linkId?: string },
  name: string,
) {
  const barrier = await freezeTeamsDocumentTransport(
    browser,
    readE2EAccount().apiOrigin,
    workspaceId,
  );
  try {
    await createTeamsRectangle(name, { waitForReceipt: false });
    const all = await retained(workspaceId),
      ids = new Set(original.map((record) => record.operationId));
    const fresh = all.filter((record) => !ids.has(record.operationId));
    expect(fresh.length).toBeGreaterThan(0);
    const linkHash =
      expected.linkId === undefined
        ? null
        : createHash('sha256').update(expected.linkId).digest('hex');
    expect(
      fresh.every(
        (record) =>
          record.origin?.endpoint === `${readE2EAccount().apiOrigin}/` &&
          record.origin.sessionIdSha256 === expected.sidHash &&
          record.origin.linkIdSha256 === linkHash,
      ),
    ).toBe(true);
    expect(immutable(await retainedOriginals(workspaceId, original))).toEqual(
      immutable(original),
    );
    console.log(
      '[Teams actual NEW source retained before publication]',
      JSON.stringify({
        count: fresh.length,
        exactCurrentSource: true,
        originalCount: original.length,
      }),
    );
  } finally {
    await barrier.restore();
  }
}
describe('Teams pending publication origins', () => {
  it('future opening and publication use the actual moved-child target link while original pending Draft bytes remain immutable and never adopt it', async () => {
    const id = randomUUID();
    const owner = await createTeamsOwner();
    const ui = teamsUi();
    const sessions: TeamsBrowser[] = [];
    let fault:
      | Awaited<ReturnType<typeof freezeTeamsDocumentTransport>>
      | undefined;
    try {
      await ui.navigate('/drafts');
      const file = await ui.createWorkspace();
      const workspaceId = file.split('/').at(-1)!;
      await createTeamsRectangle(`Published Draft ${id}`);
      const observer = await openTeamsBrowser();
      sessions.push(observer);
      await signInTeamsAccount(owner, observer);
      const baseline = await waitForCanonicalWorkspace(
        observer,
        readE2EAccount().apiOrigin,
        workspaceId,
        (head) => head.headSeq > 0,
      );
      const target = await openTeamsBrowser();
      sessions.push(target);
      const targetUi = teamsUi(target);
      await createConfirmedE2EAccount(
        { email: `pending-target-${id}@crystal.test`, password: `Pass-${id}` },
        target,
      );
      await targetUi.createTeam(`Pending destination ${id}`);
      const destination = await targetUi.createProject(
        `Explicit link target ${id}`,
      );
      await targetUi.click('Share project…');
      await targetUi.select(
        'Who can open this link',
        'Anyone with the link, signed in',
      );
      await targetUi.select('Link permission', 'Can edit');
      await targetUi.click('Save link access');
      await targetUi
        .control('Copy link')
        .waitForEnabled({ timeout: TEAMS_TIMEOUT });
      await targetUi
        .field('Current sharing link')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      const link = await targetUi.field('Current sharing link').getValue();
      await targetUi.click('Close');
      fault = await freezeTeamsDocumentTransport(
        browser,
        readE2EAccount().apiOrigin,
        workspaceId,
      );
      await createTeamsRectangle(`Unpublished private Draft ${id}`, {
        waitForReceipt: false,
      });
      const original = await retained(workspaceId);
      expect(
        await waitForCanonicalWorkspace(
          observer,
          readE2EAccount().apiOrigin,
          workspaceId,
        ),
      ).toEqual(baseline);
      await ui.navigate('/drafts');
      await ui.workspaceAction(file, 'Move…');
      await ui.fill('Known project URL or ID', String(link));
      await ui.click('Look up project');
      await ui.click('Preview transfer');
      await ui.screen('Transfer access changes');
      await ui.click('Confirm transfer');
      await ui.driver
        .$('[aria-label="Transfer resource"]')
        .waitForDisplayed({ reverse: true, timeout: TEAMS_TIMEOUT });
      expect(immutable(await retainedOriginals(workspaceId, original))).toEqual(
        immutable(original),
      );
      await fault.restore();
      fault = undefined;
      // The real transfer receipt installs the matching child hint. This is a NEW
      // foreground opening; no frozen operation or cached document is rewritten.
      await ui.navigate(file);
      await ui.control('Share').waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await browser.waitUntil(
        async () => (await ui.text()).includes(`Published Draft ${id}`),
        { timeout: TEAMS_TIMEOUT },
      );
      expect(await ui.text()).not.toContain(`Unpublished private Draft ${id}`);
      console.log(
        '[Teams moved fresh foreground]',
        JSON.stringify({
          body: await ui.text(),
          outbox: await readPendingWorkspaceOperations(browser, workspaceId),
          faultRestored: true,
        }),
      );
      const current = await principal();
      const targetLink = new URL(String(link)).searchParams.get('linkId')!;
      await captureFreshPending(
        workspaceId,
        original,
        { sidHash: current.sidHash, linkId: targetLink },
        `Fresh target publication ${id}`,
      );
      const moved = await waitForCanonicalWorkspace(
        target,
        readE2EAccount().apiOrigin,
        workspaceId,
        (head) => head.headSeq > baseline.headSeq,
        new URL(String(link)).searchParams.get('linkId')!,
      );
      expect(moved.workspaceId).toBe(workspaceId);
      expect(moved.history.slice(0, baseline.history.length)).toEqual(
        baseline.history,
      );
      expect(immutable(await retainedOriginals(workspaceId, original))).toEqual(
        immutable(original),
      );
      await targetUi.navigate(
        `${file}?linkId=${encodeURIComponent(targetLink)}`,
      );
      await targetUi
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await target.waitUntil(
        async () =>
          (await targetUi.text()).includes(`Fresh target publication ${id}`),
        { timeout: TEAMS_TIMEOUT },
      );
      expect(await targetUi.text()).not.toContain(
        `Unpublished private Draft ${id}`,
      );
      await targetUi.navigate(destination);
      expect(await targetUi.driver.$(`a[href="${file}"]`).isExisting()).toBe(
        true,
      );
    } finally {
      await fault?.restore();
      await Promise.allSettled(
        sessions.map((session) => session.deleteSession()),
      );
    }
  });
  it('same-profile real logout and same-account new SID retain original pending bytes without old cache or authority adoption', async () => {
    const id = randomUUID();
    const owner = await createTeamsOwner();
    const ui = teamsUi();
    const observer = await openTeamsBrowser();
    let fault:
      | Awaited<ReturnType<typeof freezeTeamsDocumentTransport>>
      | undefined;
    try {
      await signInTeamsAccount(owner, observer);
      await ui.navigate('/drafts');
      const file = await ui.createWorkspace();
      const workspaceId = file.split('/').at(-1)!;
      await createTeamsRectangle(`Published before logout ${id}`);
      const before = await waitForCanonicalWorkspace(
        observer,
        readE2EAccount().apiOrigin,
        workspaceId,
        (head) => head.headSeq > 0,
      );
      const old = await principal();
      fault = await freezeTeamsDocumentTransport(
        browser,
        readE2EAccount().apiOrigin,
        workspaceId,
      );
      await createTeamsRectangle(`Private pending before logout ${id}`, {
        waitForReceipt: false,
      });
      const original = await retained(workspaceId);
      expect(
        await waitForCanonicalWorkspace(
          observer,
          readE2EAccount().apiOrigin,
          workspaceId,
        ),
      ).toEqual(before);
      await switchE2EAccount(owner);
      const fresh = await principal();
      console.log(
        '[Teams same-account actual new SID]',
        JSON.stringify({
          sameAccount: fresh.userId === old.userId,
          newSid: fresh.sidHash !== old.sidHash,
        }),
      );
      expect(fresh.userId).toBe(old.userId);
      expect(fresh.sidHash).not.toBe(old.sidHash);
      expect(immutable(await retainedOriginals(workspaceId, original))).toEqual(
        immutable(original),
      );
      await fault.restore();
      fault = undefined;
      await ui.navigate(file);
      await ui.control('Share').waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await browser.waitUntil(
        async () => (await ui.text()).includes(`Published before logout ${id}`),
        { timeout: TEAMS_TIMEOUT },
      );
      expect(await ui.text()).not.toContain(
        `Private pending before logout ${id}`,
      );
      expect(
        await waitForCanonicalWorkspace(
          observer,
          readE2EAccount().apiOrigin,
          workspaceId,
        ),
      ).toEqual(before);
      expect(immutable(await retainedOriginals(workspaceId, original))).toEqual(
        immutable(original),
      );
      await captureFreshPending(
        workspaceId,
        original,
        { sidHash: fresh.sidHash },
        `Fresh session publication ${id}`,
      );
      await waitForCanonicalWorkspace(
        observer,
        readE2EAccount().apiOrigin,
        workspaceId,
        (head) => head.headSeq > before.headSeq,
      );
      const observerUi = teamsUi(observer);
      await observerUi.navigate(file);
      await observerUi
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await observer.waitUntil(
        async () =>
          (await observerUi.text()).includes(`Fresh session publication ${id}`),
        { timeout: TEAMS_TIMEOUT },
      );
      expect(await observerUi.text()).not.toContain(
        `Private pending before logout ${id}`,
      );

      expect(immutable(await retainedOriginals(workspaceId, original))).toEqual(
        immutable(original),
      );
    } finally {
      await fault?.restore();
      await observer.deleteSession();
    }
  });
});
