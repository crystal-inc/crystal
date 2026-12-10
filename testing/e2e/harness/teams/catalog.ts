import { randomUUID } from 'node:crypto';
import {
  DOCUMENT_FAULT_ORIGIN_ENV,
  DOCUMENT_FAULT_KEY_ENV,
  fingerprintDocumentCredential,
} from '../../services/authStack/documentTransportFaultProxy.ts';
import { fileURLToPath } from 'node:url';
import { createMacOsShell } from '../native/macosShell.ts';
import { WORKSPACE_SUBPROTOCOLS } from '../../../../packages/server/api-contracts/src/workspace-realtime/protocol.ts';
import { browser } from '@wdio/globals';
import { createHarness } from '../index.ts';
import { clearFocusedField } from '../core/input/clearFocusedField.ts';
import { inputAdapterKey } from '../core/runtime/adapters.ts';
import { observedValue, retryableObservation } from '../core/wait.ts';
import {
  createFileTransport,
  inputDocumentPath,
  uploadFileToBrowser,
} from '../core/files.ts';
import {
  domElementBounds,
  isRetryableElementLookupError,
} from '../core/accessibility/element.ts';
import { remote } from 'webdriverio';
import { selectOptionByVisibleText } from '../editor/properties.ts';
import { resolveWebE2EServer } from '../../config/webServer.ts';

import { TEAMS_TIMEOUT } from './constants.ts';
import {
  focusNativeCanvas,
  readTeamsCanvasReadiness,
  waitForTeamsCanvasReady,
} from './canvasReadiness.ts';

export type TeamsBrowser = WebdriverIO.Browser;
export { TEAMS_TIMEOUT } from './constants.ts';

export function xpathLiteral(value: string): string {
  if (!value.includes("'")) return `'${value}'`;
  if (!value.includes('"')) return `"${value}"`;
  return `concat(${value
    .split("'")
    .map((part) => `'${part}'`)
    .join(', "\'", ')})`;
}

/** Accessible DOM surfaces shared by Chromium and the packaged embedded WebView. */
export function teamsUi(driver: TeamsBrowser = browser) {
  const control = (name: string) =>
    driver.$(
      `//button[@aria-label=${xpathLiteral(name)} or (not(@aria-label) and normalize-space(.)=${xpathLiteral(name)})]`,
    );
  const fieldSelector = (name: string) =>
    `//*[self::input or self::select or self::textarea][@aria-label=${xpathLiteral(name)}] | //label[normalize-space(text())=${xpathLiteral(name)} or span[normalize-space(.)=${xpathLiteral(name)}]]//*[self::input or self::select or self::textarea] | //*[@id=//label[normalize-space(.)=${xpathLiteral(name)}]/@for]`;
  const field = (name: string) => driver.$(fieldSelector(name));
  // The embedded service reports its real WebKit browser name after session creation.
  // Secondary Chrome actors keep their browser transport even during a native primary run.
  const native =
    driver === browser &&
    createHarness().automationProfile.id === 'macos-embedded';
  const activate = async (
    element: ReturnType<TeamsBrowser['$']> | WebdriverIO.Element,
  ) => {
    const resolved = await element.getElement();
    return native
      ? createHarness().input.clickControl(resolved)
      : resolved.click();
  };
  return {
    driver,
    control,
    field,
    activate,
    async press(key: string) {
      if (native) await createHarness().input.keyboard.press(key);
      else await driver.keys(key);
      if (key === 'Tab' || key === 'Shift+Tab') {
        // Floating UI forwards focus from its portal guard on the next frame.
        // Wait only for that transfer; the caller still checks the real owner.
        await driver.waitUntil(
          () =>
            driver.execute(
              () =>
                !document.activeElement?.hasAttribute(
                  'data-floating-ui-focus-guard',
                ),
            ),
          {
            timeout: TEAMS_TIMEOUT,
            timeoutMsg: 'Floating UI focus guard did not retire after Tab',
          },
        );
      }
    },
    async click(name: string) {
      await control(name).waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await control(name).waitForEnabled({ timeout: TEAMS_TIMEOUT });
      // Focusable unavailable actions retain native focus but cannot activate yet.
      await driver.waitUntil(
        async () =>
          (await control(name).getAttribute('aria-disabled')) !== 'true',
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg: `Product action ${name} must become available`,
        },
      );
      await activate(await control(name));
    },
    async fill(name: string, value: string) {
      let found: WebdriverIO.Element | undefined;
      await driver.waitUntil(
        async () => {
          const candidates = await driver.$$(fieldSelector(name)).getElements();
          const visible = [];
          for (const candidate of candidates)
            if (await candidate.isDisplayed()) visible.push(candidate);
          if (visible.length > 1)
            throw new Error(`More than one visible field named ${name}`);
          found = visible[0];
          return found !== undefined;
        },
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg: `One visible product field named ${name}`,
        },
      );
      if (!found) throw new Error(`Product field ${name} disappeared`);
      const input = found;
      await activate(driver.$(fieldSelector(name)));
      if (native) {
        const harness = createHarness();
        const read = () => field(name).getValue();
        await clearFocusedField(
          harness.input,
          inputAdapterKey(
            harness.target,
            harness.automationProfile,
            'keyboard',
          ),
          read,
          async () => {
            try {
              return observedValue(await read());
            } catch (error) {
              if (isRetryableElementLookupError(error))
                return retryableObservation(error);
              throw error;
            }
          },
          `field ${JSON.stringify(name)}`,
        );
        await harness.input.keyboard.type(value);
        return;
      }
      await driver.keys(['Meta', 'a']);
      await driver.keys('Backspace');
      await input.addValue(value);
    },
    async select(name: string, text: string) {
      await field(name).waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await field(name).waitForEnabled({ timeout: TEAMS_TIMEOUT });
      await selectOptionByVisibleText(
        await field(name).getElement(),
        text,
        driver,
      );
    },
    async screen(name: string) {
      await driver.waitUntil(
        async () => {
          const candidates = await driver
            .$$(`//*[@aria-label=${xpathLiteral(name)}]`)
            .getElements();
          for (const candidate of candidates)
            if (await candidate.isDisplayed()) return true;
          return false;
        },
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg: `Visible product surface ${name}`,
        },
      );
    },
    async text() {
      return driver.$('body').getText();
    },
    async navigate(path: string) {
      if (!native) {
        const context = await driver.getWindowHandle();
        await driver.switchToWindow(context);
        await driver.browsingContextActivate({ context });
      }
      // Internal route setup follows the same product history subscription in both DOM hosts.
      // This is not evidence that a user clicked a navigation control or opened an external link.
      await driver.execute((url: string) => {
        window.history.pushState(null, '', url);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, path);
      // History changes synchronously, but React has not necessarily committed
      // the requested route. An old page can expose the same Share/New file
      // control and must not receive this navigation's next action.
      // Public links use workspace/project aliases; the committed product route
      // uses editor/projects. Preserve the exact resource, query and fragment.
      const committedPath = path.replace(
        /^\/(workspace|project)\/([^/?#]+)(?=[?#]|$)/,
        (_match, kind: string, id: string) =>
          `/${kind === 'workspace' ? 'editor' : 'projects'}/${id}`,
      );
      await driver.waitUntil(
        async () =>
          (await driver.$('[aria-label="E2E committed route"]').getValue()) ===
          committedPath,
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg:
            'The product must commit the requested route before its controls are used',
        },
      );
    },
    async openLink(url: string) {
      if (native) {
        // Mailed/shared links address the paired web host. Keep native actors
        // in their packaged app, with its real bearer session and Metal host.
        const link = new URL(url, resolveWebE2EServer().baseUrl);
        if (link.origin !== new URL(resolveWebE2EServer().baseUrl).origin)
          throw new Error(
            'Native Teams link must belong to the paired web app',
          );
        await this.navigate(`${link.pathname}${link.search}${link.hash}`);
        return;
      }
      if (!native) {
        const context = await driver.getWindowHandle();
        await driver.switchToWindow(context);
        await driver.browsingContextActivate({ context });
      }
      await driver.url(url);
    },
    async workspaceAction(path: string, name: string) {
      const link = driver.$(`//a[@href=${xpathLiteral(path)}]`);
      await link.waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      if (native) {
        const h = createHarness();
        await h.input.movePointerTo(
          await domElementBounds(await link.getElement()),
        );
      } else await link.moveTo();
      const trigger = driver.$(
        `//a[@href=${xpathLiteral(path)}]/ancestor::li[1]//button[starts-with(@aria-label,'Actions for ')]`,
      );
      await trigger.waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      if (native)
        await createHarness().input.clickControl(await trigger.getElement(), {
          mustBeAimed: 'opens-menu',
        });
      else await trigger.click();
      const option = driver.$(
        `//*[@role='menuitem'][normalize-space(.)=${xpathLiteral(name)}]`,
      );
      await option.waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      if (native)
        await createHarness().input.clickControl(await option.getElement(), {
          mustBeAimed: 'menu-item',
        });
      else await option.click();
    },
    async importWorkspace() {
      await this.control('Import .crystal').waitForDisplayed({
        timeout: TEAMS_TIMEOUT,
      });
      const selectFile = async () => {
        if (driver === browser) {
          const harness = createHarness();
          await createFileTransport(
            harness.target,
            harness.automationProfile,
          ).importDocument('round-trip.crystal');
        } else {
          const uploaded = await uploadFileToBrowser(
            driver,
            inputDocumentPath('round-trip.crystal'),
          );
          await driver.$('input[type="file"]').addValue(uploaded);
        }
      };
      await Promise.all([selectFile(), this.click('Import .crystal')]);
      await driver.waitUntil(
        async () =>
          new URL(await driver.getUrl()).pathname.startsWith('/editor/'),
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg: 'The actual imported child must open its editor',
        },
      );
      await this.control('Share').waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      return new URL(await driver.getUrl()).pathname;
    },
    async createWorkspace() {
      await this.click('New file');
      await driver.waitUntil(
        async () =>
          new URL(await driver.getUrl()).pathname.startsWith('/editor/'),
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg: 'Actual created workspace must open its editor',
        },
      );
      await this.control('Share').waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      return new URL(await driver.getUrl()).pathname;
    },
    async createTeam(name: string) {
      const switcher = driver.$(
        "//button[starts-with(@aria-label, 'Switch team: ')]",
      );
      await switcher.waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await switcher.waitForEnabled({ timeout: TEAMS_TIMEOUT });
      await activate(switcher);
      await this.click('Create team');
      await this.fill('Team name', name);
      await activate(
        await driver.$('//div[@role="dialog"]//button[@type="submit"]'),
      );
      await driver.waitUntil(
        async () =>
          /^\/teams\/[^/]+$/.test(new URL(await driver.getUrl()).pathname) &&
          (await switcher.getAttribute('aria-label')) ===
            `Switch team: ${name}`,
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg: `Created team ${name} must open its team page and be the current workspace`,
        },
      );
      return decodeURIComponent(
        new URL(await driver.getUrl()).pathname.split('/').at(-1)!,
      );
    },
    async createProject(name: string) {
      await this.click('New project');
      await this.fill('Project name', name);
      await this.click('Create project');
      await driver
        .$(`//h1[normalize-space(.)=${xpathLiteral(name)}]`)
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      return new URL(await driver.getUrl()).pathname;
    },
  };
}

/** Distinct Chrome session owns a distinct cookie jar/profile, while the primary session remains open. */
export async function openTeamsBrowser(): Promise<TeamsBrowser> {
  const driver = await remote({
    transformRequest: (request) => {
      if (request.headers instanceof Headers)
        request.headers.delete('Content-Length');
      return request;
    },
    logLevel: 'error',
    // Matches the runner config: `$` answers the first match.
    strictSelectors: false,
    baseUrl: resolveWebE2EServer().baseUrl,
    capabilities: {
      browserName: 'chrome',
      webSocketUrl: true,
      'goog:chromeOptions': {
        args: [
          '--window-size=1200,800',
          '--force-color-profile=srgb',
          ...(process.env.CRYSTAL_E2E_HEADLESS === '1'
            ? ['--headless=new']
            : []),
        ],
      },
    },
  });
  try {
    await driver.url(resolveWebE2EServer().baseUrl);
    return driver;
  } catch (error) {
    await driver.deleteSession();
    throw error;
  }
}

/** A real editor gesture in the selected secondary browser; no scene or operation API injection. */
export async function drawTeamsRectangle(driver: TeamsBrowser): Promise<void> {
  const ui = teamsUi(driver);
  const context = await driver.getWindowHandle();
  await driver.browsingContextActivate({ context });
  const canvas = await driver.$('canvas');
  await canvas.waitForDisplayed({ timeout: TEAMS_TIMEOUT });
  const p = await canvas.getLocation();
  const size = await canvas.getSize();
  await canvas.click();
  await ui.press('r');
  await driver.performActions([
    {
      type: 'pointer',
      id: 'teams-actual-mouse',
      parameters: { pointerType: 'mouse' },
      actions: [
        {
          type: 'pointerMove',
          duration: 0,
          x: Math.round(p.x + size.width * 0.4),
          y: Math.round(p.y + size.height * 0.35),
        },
        { type: 'pointerDown', button: 0 },
        {
          type: 'pointerMove',
          duration: 250,
          x: Math.round(p.x + size.width * 0.6),
          y: Math.round(p.y + size.height * 0.55),
        },
        { type: 'pointerUp', button: 0 },
      ],
    },
  ]);
  await driver.releaseActions();
}

/** Observe canonical bytes and history through the current browser's real authenticated read routes. */
export async function readCanonicalWorkspace(
  driver: TeamsBrowser,
  apiOrigin: string,
  workspaceId: string,
  linkId?: string,
  diagnosticAfter?: number,
) {
  return driver.execute(
    async (
      origin: string,
      id: string,
      link: string | undefined,
      protocol: string,
      diagnosticAfter: number | null,
    ) => {
      const sessionResponse = await fetch(`${origin}/auth/session`, {
        credentials: 'include',
        signal: AbortSignal.timeout(15000),
      });
      if (!sessionResponse.ok)
        throw new Error(
          `Canonical observer session HTTP ${sessionResponse.status}`,
        );
      const session = await sessionResponse.json();
      if (
        typeof session.principal?.userId !== 'string' ||
        typeof session.principal?.sessionId !== 'string'
      )
        throw new Error(
          'Canonical observer has no current authenticated identity',
        );
      const headers: Record<string, string> = {
        'x-crystal-csrf': session.csrfToken,
      };
      if (link) headers['x-crystal-resource-link'] = link;
      const read = async (path: string, fencedSnapshot = false) => {
        const response = await fetch(`${origin}${path}`, {
          credentials: 'include',
          headers,
          signal: AbortSignal.timeout(15000),
        });
        if (fencedSnapshot && response.status === 409)
          throw new Error('Canonical document advanced during observation');
        if (!response.ok)
          throw new Error(
            `Canonical observer ${path.split('?')[0]} HTTP ${response.status}`,
          );
        return response;
      };
      const probe = await (
        await read(`/rpc/documents/${encodeURIComponent(id)}/probe`)
      ).json();
      if (probe.status !== 'existing')
        throw new Error('Actual workspace has no canonical document yet');
      const endpoint = new URL('/realtime/workspace', origin);
      endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
      if (link) endpoint.searchParams.set('linkId', link);
      const socket = new WebSocket(endpoint.href, [
        protocol,
        session.csrfToken,
      ]);
      let retired = false;
      const retire = () => {
        retired = true;
        socket.close(1000, 'canonical observer retired');
      };
      window.addEventListener('pagehide', retire, { once: true });
      try {
        const frame = await new Promise<{
          kind: string;
          documentId: string;
          generation: number;
          currentServerSeq: number;
          stateHash: string;
          snapshotUpdateDigest?: string;
          sync?: string;
          snapshot?: string;
          url?: string;
        }>((resolve, reject) => {
          const timeout = setTimeout(() => {
            socket.close();
            reject(
              new Error(
                'Canonical observer did not receive an authorized snapshot frame',
              ),
            );
          }, 15000);
          const fail = (message: string) => {
            clearTimeout(timeout);
            socket.close();
            reject(new Error(message));
          };
          socket.onopen = () =>
            socket.send(
              JSON.stringify({
                kind: 'hello',
                documentId: id,
                roomId: id,
                stateVector: 'AA==',
                cursor: null,
              }),
            );
          socket.onerror = () =>
            fail('Canonical observer websocket connection failed');
          socket.onclose = (event) =>
            fail(`Canonical observer websocket closed ${event.code}`);
          socket.onmessage = (event) => {
            try {
              const message = JSON.parse(String(event.data));
              if (
                !['accepted', 'needsFullSnapshot', 'snapshotPointer'].includes(
                  message.kind,
                )
              )
                return fail(
                  `Canonical observer expected snapshot, got ${message.kind}`,
                );
              clearTimeout(timeout);
              resolve(message);
            } catch {
              fail('Canonical observer received invalid JSON');
            }
          };
        });
        if (frame.documentId !== id || frame.generation !== probe.generation)
          throw new Error(
            'Canonical observer snapshot identity disagrees with actual document',
          );
        const history: Array<{
          serverSeq: number;
          updateId: string | null;
          updateHash: string;
          stateHash: string;
        }> = [];
        const diagnosticRows: {
          serverSeq: number;
          updateId: string | null;
          updateHash: string;
          update: string;
        }[] = [];
        let diagnosticBytes = 0;
        let cursor = 0;
        let headSeq: number | undefined;
        let stateHash: string | undefined;
        for (let pageNumber = 0; pageNumber < 100; pageNumber++) {
          const page = await (
            await read(
              `/rpc/documents/${encodeURIComponent(id)}/updates?generation=${probe.generation}&afterSeq=${cursor}`,
            )
          ).json();
          if (
            headSeq !== undefined &&
            (page.headSeq !== headSeq || page.headStateHash !== stateHash)
          )
            throw new Error('Canonical document advanced during observation');
          headSeq = page.headSeq;
          stateHash = page.headStateHash;
          for (const row of page.items) {
            history.push({
              serverSeq: row.serverSeq,
              updateId: row.updateId,
              updateHash: row.updateHash,
              stateHash: row.stateHash,
            });
            if (diagnosticAfter !== null && row.serverSeq > diagnosticAfter) {
              if (
                typeof row.update !== 'string' ||
                diagnosticRows.length >= 16 ||
                (diagnosticBytes += row.update.length) > 2 * 1024 * 1024
              )
                throw new Error(
                  'Canonical diagnostic rows exceed the bounded inline probe',
                );
              diagnosticRows.push({
                serverSeq: row.serverSeq,
                updateId: row.updateId,
                updateHash: row.updateHash,
                update: row.update,
              });
            }
          }
          if (!page.hasMore) break;
          if (page.nextSeq <= cursor)
            throw new Error('Canonical history cursor did not advance');
          cursor = page.nextSeq;
          if (pageNumber === 99)
            throw new Error('Canonical history exceeds bounded observer');
        }
        if (headSeq === undefined || stateHash === undefined)
          throw new Error('Missing actual canonical head');
        if (frame.currentServerSeq !== headSeq || frame.stateHash !== stateHash)
          throw new Error('Canonical document advanced during observation');
        let bytes: ArrayBuffer;
        if (frame.kind === 'snapshotPointer') {
          if (!frame.url)
            throw new Error('Canonical snapshot pointer has no URL');
          const pointer = new URL(frame.url, origin);
          if (
            pointer.origin !== new URL(origin).origin ||
            pointer.pathname !==
              `/rpc/documents/${encodeURIComponent(id)}/snapshot` ||
            pointer.username ||
            pointer.password ||
            pointer.hash
          )
            throw new Error(
              'Canonical snapshot pointer left the exact authenticated document route',
            );
          bytes = await (
            await read(`${pointer.pathname}${pointer.search}`, true)
          ).arrayBuffer();
        } else {
          const encoded =
            frame.kind === 'accepted' ? frame.sync : frame.snapshot;
          if (typeof encoded !== 'string')
            throw new Error('Canonical snapshot frame has no bytes');
          bytes = Uint8Array.from(atob(encoded), (character) =>
            character.charCodeAt(0),
          ).buffer;
        }
        const hash = await crypto.subtle.digest('SHA-256', bytes);
        const snapshotSha256 = `sha256:${Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')}`;
        if (
          frame.kind === 'accepted' &&
          frame.snapshotUpdateDigest === undefined
        ) {
          // Hello requested the empty state vector, so accepted.sync must be
          // the whole snapshot. New servers omit its raw digest; verify those
          // exact bytes independently through the authenticated head fence.
          const query = new URLSearchParams({
            generation: String(frame.generation),
            serverSeq: String(frame.currentServerSeq),
            digest: snapshotSha256,
          });
          const proof = await read(
            `/rpc/documents/${encodeURIComponent(id)}/snapshot?${query}`,
            true,
          );
          // CORS may hide ETag; the authenticated route still verifies the
          // requested digest, and its bytes must match below in either case.
          const advertisedProofDigest = proof.headers.get('ETag');
          if (
            advertisedProofDigest !== null &&
            advertisedProofDigest !== `"${snapshotSha256}"`
          )
            throw new Error(
              'Canonical snapshot proof disagrees with actual raw snapshot digest',
            );
          const confirmed = new Uint8Array(await proof.arrayBuffer());
          const observed = new Uint8Array(bytes);
          if (
            confirmed.byteLength !== observed.byteLength ||
            confirmed.some((byte, index) => byte !== observed[index])
          )
            throw new Error(
              'Canonical snapshot proof disagrees with observed snapshot bytes',
            );
        } else if (snapshotSha256 !== frame.snapshotUpdateDigest)
          throw new Error(
            'Canonical snapshot bytes disagree with actual raw snapshot digest',
          );
        const currentResponse = await fetch(`${origin}/auth/session`, {
          credentials: 'include',
          signal: AbortSignal.timeout(15000),
        });
        if (!currentResponse.ok)
          throw new Error('Canonical observer session retired');
        const currentSession = await currentResponse.json();
        if (
          retired ||
          currentSession.principal?.userId !== session.principal.userId ||
          currentSession.principal?.sessionId !== session.principal.sessionId
        )
          throw new Error('Canonical observer session changed');
        return {
          workspaceId: id,
          generation: probe.generation as number,
          headSeq,
          stateHash,
          history,
          snapshotSha256,
          byteLength: bytes.byteLength,
          ...(diagnosticAfter === null
            ? {}
            : {
                diagnostics: {
                  rows: diagnosticRows,
                  snapshot: (() => {
                    if (bytes.byteLength > 2 * 1024 * 1024)
                      throw new Error(
                        'Canonical diagnostic snapshot exceeds bounded probe',
                      );
                    let binary = '';
                    for (const byte of new Uint8Array(bytes))
                      binary += String.fromCharCode(byte);
                    return btoa(binary);
                  })(),
                },
              }),
        };
      } finally {
        window.removeEventListener('pagehide', retire);
        socket.close(1000, 'canonical observer complete');
      }
    },
    apiOrigin,
    workspaceId,
    linkId,
    WORKSPACE_SUBPROTOCOLS.cookie.current,
    diagnosticAfter ?? null,
  );
}

/** Read only: retain opaque identity/digest proof without logging credentials or mutating IDB. */
export async function readPendingWorkspaceOperations(
  driver: TeamsBrowser,
  workspaceId: string,
) {
  return driver.execute(async (id: string) => {
    if (
      !(await indexedDB.databases()).some(
        (database) => database.name === 'crystal-document-sync-outbox',
      )
    )
      return [];
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('crystal-document-sync-outbox');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        request.transaction?.abort();
        reject(new Error('Existing outbox disappeared'));
      };
    });
    try {
      const stores = await Promise.all(
        ['operations', 'schedule'].map(
          (name) =>
            new Promise<unknown[]>((resolve, reject) => {
              const request = database
                .transaction(name, 'readonly')
                .objectStore(name)
                .getAll();
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            }),
        ),
      );
      const digest = async (bytes: BufferSource) =>
        `${Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) => n.toString(16).padStart(2, '0')).join('')}`;
      const textDigest = async (value: unknown) =>
        value === null || value === undefined
          ? null
          : digest(new TextEncoder().encode(String(value)));
      const schedule = stores[1] as Array<{
        operationId: string;
        sequence: number;
        legacy: boolean;
      }>;
      const operations = stores[0] as Array<{
        operationId: string;
        workspaceId: string;
        accountId: string;
        kind: string;
        generation: number | null;
        updateId: string | null;
        state: string;
        bytes: Blob | Uint8Array;
        sha256: string | null;
        byteLength: number;
        uploadUrl: string | null;
        uploadId: string | null;
        origin?: { endpoint: string; sessionId: string; linkId?: string };
      }>;
      return Promise.all(
        operations
          .filter((record) => record.workspaceId === id)
          .map(async (record) => ({
            operationId: record.operationId,
            workspaceId: record.workspaceId,
            kind: record.kind,
            generation: record.generation,
            updateId: record.updateId,
            state: record.state,
            sha256: record.sha256,
            actualBytesSha256: await digest(
              record.bytes instanceof Blob
                ? await record.bytes.arrayBuffer()
                : record.bytes.slice().buffer,
            ),
            byteLength: record.byteLength,
            sequence: schedule.find(
              (entry) => entry.operationId === record.operationId,
            )?.sequence,
            legacy: schedule.find(
              (entry) => entry.operationId === record.operationId,
            )?.legacy,
            accountIdSha256: await textDigest(record.accountId),
            uploadUrlSha256: await textDigest(record.uploadUrl),
            uploadIdSha256: await textDigest(record.uploadId),
            origin: record.origin
              ? {
                  endpoint: record.origin.endpoint,
                  sessionIdSha256: await textDigest(record.origin.sessionId),
                  linkIdSha256: await textDigest(record.origin.linkId),
                }
              : null,
          })),
      );
    } finally {
      database.close();
    }
  }, workspaceId);
}

export async function createTeamsRectangle(
  name: string,
  options: { waitForReceipt?: boolean } = {},
): Promise<void> {
  const h = createHarness();
  const ui = teamsUi();
  const renderer = h.target.renderer === 'metal' ? 'Metal' : 'WASM';
  await waitForTeamsCanvasReady(ui.driver, { renderer });
  // Real hosted files render the public canvas without the E2E fixture's scene mirror.
  // Use that actual visible canvas for physical input and the real inspector for evidence.
  const canvas = await ui.driver.$('canvas');
  await canvas.waitForDisplayed({ timeout: TEAMS_TIMEOUT });
  const bounds = await domElementBounds(await canvas.getElement());
  const points = [
    { x: bounds.x + bounds.width * 0.4, y: bounds.y + bounds.height * 0.35 },
    { x: bounds.x + bounds.width * 0.6, y: bounds.y + bounds.height * 0.55 },
  ];
  if (h.target.os === 'macos') await focusNativeCanvas(points[0]!);
  await h.editor.selectTool('rectangle');
  await waitForTeamsCanvasReady(ui.driver, { renderer, points });
  await h.input.dragBounds({
    bounds,
    from: { x: 0.4, y: 0.35 },
    to: { x: 0.6, y: 0.55 },
  });
  let rectangle: WebdriverIO.Element | undefined;
  try {
    await ui.driver.waitUntil(
      async () => {
        const layers = await ui.driver.$$('[role="treeitem"]').getElements();
        const rectangles: WebdriverIO.Element[] = [];
        for (const layer of layers)
          if (
            /^Rectangle(?: \d+)?$/.test(
              (await layer.getAttribute('aria-label')) ?? '',
            )
          )
            rectangles.push(layer);
        if (rectangles.length > 1)
          throw new Error(
            'Physical creation must expose one actual new Rectangle layer',
          );
        rectangle = rectangles[0];
        return rectangle !== undefined;
      },
      { timeout: TEAMS_TIMEOUT },
    );
  } catch (error) {
    const readiness = await readTeamsCanvasReadiness(ui.driver, points).catch(
      () => 'unavailable',
    );
    throw new Error(
      `Physical creation must expose its actual Rectangle layer; readiness=${JSON.stringify(readiness)}`,
      { cause: error },
    );
  }
  await ui.activate(rectangle!);
  await ui
    .control('Rename selected layer')
    .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
  const selected = await ui.control('Rename selected layer').getText();
  if (selected !== (await rectangle!.getAttribute('aria-label')))
    throw new Error(`Actual newly created layer is ${selected}`);
  // The shared editor rename owns input focus, native typing, commit, and
  // observation. A second hand-written form flow can type before focus settles.
  await h.editor.renameSelectedLayer(name);
  const id = new URL(await ui.driver.getUrl()).pathname.split('/').at(-1)!;
  if (options.waitForReceipt === false) return;
  await ui.driver.waitUntil(
    async () =>
      (await readPendingWorkspaceOperations(ui.driver, id)).length === 0,
    {
      timeout: TEAMS_TIMEOUT,
      timeoutMsg:
        'Original frozen gesture bytes must receive their actual receipt before baseline observation',
    },
  );
}

export async function waitForCanonicalWorkspace(
  driver: TeamsBrowser,
  apiOrigin: string,
  workspaceId: string,
  predicate: (
    value: Awaited<ReturnType<typeof readCanonicalWorkspace>>,
  ) => boolean = () => true,
  linkId?: string,
) {
  let observed: Awaited<ReturnType<typeof readCanonicalWorkspace>> | undefined;
  let lastError: unknown;
  await driver
    .waitUntil(
      async () => {
        try {
          observed = await readCanonicalWorkspace(
            driver,
            apiOrigin,
            workspaceId,
            linkId,
          );
          return predicate(observed);
        } catch (error) {
          if (
            !(error instanceof Error) ||
            (!error.message.includes('no canonical document yet') &&
              !error.message.includes('HTTP 404') &&
              !error.message.includes('advanced during observation'))
          )
            throw error;
          lastError = error;
          return false;
        }
      },
      {
        timeout: TEAMS_TIMEOUT,
        timeoutMsg: `Actual canonical workspace ${workspaceId} must reach the observed published state`,
      },
    )
    .catch((error) => {
      throw new Error(
        `Canonical observation failed for ${workspaceId}; last head ${observed?.headSeq ?? 'unread'}; ${lastError instanceof Error ? lastError.message : error instanceof Error ? error.message : String(error)}`,
        {
          cause: lastError ?? error,
        },
      );
    });
  if (!observed) throw new Error('Missing successful canonical observation');
  return observed;
}

/** Real current-principal trash projection; no clock, database or mutation shortcut. */
export async function readCurrentTrash(
  driver: TeamsBrowser,
  apiOrigin: string,
  scope: { kind: 'personal' } | { kind: 'team'; teamId: string },
) {
  return driver.execute(
    async (
      origin: string,
      selection: { kind: 'personal' } | { kind: 'team'; teamId: string },
    ) => {
      const session = await (
        await fetch(`${origin}/auth/session`, {
          credentials: 'include',
          signal: AbortSignal.timeout(15000),
        })
      ).json();
      const response = await fetch(`${origin}/rpc/catalog/trash/list`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'x-crystal-csrf': session.csrfToken,
        },
        body: JSON.stringify({
          json: { scope: selection, page: { after: null, limit: 100 } },
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok)
        throw new Error(`Actual trash projection HTTP ${response.status}`);
      const payload = await response.json();
      if (!Array.isArray(payload.json?.items))
        throw new Error('Actual trash projection missing items');
      return payload.json.items.map(
        (entry: {
          resource: { kind: string; id: string };
          name: string;
          trashedAt: number;
          expiresAt: number;
          capabilities: { canRestore: boolean };
        }) => ({
          resource: entry.resource,
          name: entry.name,
          trashedAt: entry.trashedAt,
          expiresAt: entry.expiresAt,
          canRestore: entry.capabilities.canRestore,
        }),
      );
    },
    apiOrigin,
    scope,
  );
}

/** Installs the committed verbatim golden package through the actual supported file selector. */
export async function installTeamsAuthorityPlugin(): Promise<void> {
  const h = createHarness();
  const ui = teamsUi();
  const path = fileURLToPath(
    new URL(
      '../../fixtures/plugins/authority-guard.crystal-plugin',
      import.meta.url,
    ),
  );
  await ui.click('Plugins');
  await ui
    .control('Install local plugin')
    .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
  const pick = async () => {
    if (h.automationProfile.id === 'web-chromium') {
      const uploaded = await uploadFileToBrowser(ui.driver, path);
      await ui.driver.$('input[type="file"]').addValue(uploaded);
    } else if (h.automationProfile.id === 'macos-mac2')
      await createMacOsShell(
        h.target,
        h.automationProfile,
      ).chooseFileInOpenDialog(path);
    else
      throw new Error(
        'Plugin file selection requires the registered web-upload or mac2 native picker profile',
      );
  };
  await Promise.all([pick(), ui.click('Install local plugin')]);
  await ui.screen('Install golden.universal');
  await ui.click('Install');
  await ui
    .control('Run Golden universal plugin')
    .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
}

/** Failure evidence only: current actor UI and real authorized read status, never credentials. */
export async function captureTeamsAccessFailure(
  driver: TeamsBrowser,
  apiOrigin: string,
  workspaceId: string,
  label: string,
) {
  const evidence = await driver.execute(
    async (origin: string, id: string) => {
      const current = await fetch(`${origin}/auth/session`, {
        credentials: 'include',
        signal: AbortSignal.timeout(15000),
      });
      if (!current.ok)
        return { sessionStatus: current.status, body: document.body.innerText };
      const session = await current.json();
      const response = await fetch(
        `${origin}/rpc/documents/${encodeURIComponent(id)}/probe`,
        {
          credentials: 'include',
          headers: { 'x-crystal-csrf': session.csrfToken },
          signal: AbortSignal.timeout(15000),
        },
      );
      return {
        sessionStatus: current.status,
        probeStatus: response.status,
        probe: await response.text(),
        path: location.pathname,
        body: document.body.innerText,
      };
    },
    apiOrigin,
    workspaceId,
  );
  console.log(`[Teams access evidence ${label}]`, JSON.stringify(evidence));
  await driver.saveScreenshot(`/tmp/task19-${label}-${Date.now()}.png`);
}

const teamsTransportOwners = new WeakSet<object>();
/** Retires the actual acquired writer through the run-owned proxy. Application bytes and authority remain unchanged. */
export async function freezeTeamsDocumentTransport(
  driver: TeamsBrowser,
  apiOrigin: string,
  workspaceId: string,
) {
  const origin = new URL(apiOrigin);
  const controlOrigin = process.env[DOCUMENT_FAULT_ORIGIN_ENV];
  const key = process.env[DOCUMENT_FAULT_KEY_ENV];
  if (
    origin.protocol !== 'http:' ||
    origin.hostname !== 'localhost' ||
    origin.href !== `${origin.origin}/` ||
    !origin.port ||
    !/^[A-Za-z0-9_-]+$/.test(workspaceId)
  )
    throw new Error(
      'Document fault requires exact isolated localhost API and actual resource ID',
    );
  if (
    !controlOrigin ||
    !key ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(controlOrigin) ||
    !/^([a-f0-9]{64})$/.test(key)
  )
    throw new Error(
      'Selected run did not own a document transport fault capability',
    );
  if (teamsTransportOwners.has(driver))
    throw new Error('A document fault already owns this actor');
  // HttpOnly credentials are read by the existing browser automation transport, never page code or logs.
  const cookies = await driver.getCookies({ name: 'crystal_access_token' });
  if (cookies.length !== 1)
    throw new Error(
      'Document fault requires exactly one actual cookie credential',
    );
  let credential: string;
  try {
    credential = decodeURIComponent(cookies[0]!.value);
  } catch {
    throw new Error('Actual cookie credential is unparseable');
  }
  const fingerprint = fingerprintDocumentCredential(key, credential);
  credential = '';
  const command = async (
    path: 'activate' | 'restore' | 'status',
    body: unknown,
  ) => {
    const response = await fetch(`${controlOrigin}/${path}`, {
      method: 'POST',
      headers: {
        'x-crystal-e2e-fault-key': key,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Owned document fault ${path} HTTP ${response.status}`);
    }
    return (await response.json()) as {
      lease: string;
      closedSockets: number;
      blockedPublications: number;
      refusedUpgrades: number;
    };
  };
  teamsTransportOwners.add(driver);
  let lease: string | undefined;
  let retired = false;
  const restore = async () => {
    if (retired) return;
    retired = true;
    try {
      if (lease) await command('restore', { lease });
    } finally {
      teamsTransportOwners.delete(driver);
    }
  };
  try {
    // The caller has positively exposed the actual editor; the proxy additionally requires its unique live hello socket.
    const barrier = await command('activate', {
      documentId: workspaceId,
      fingerprint,
      carrier: 'cookie',
      origin: resolveWebE2EServer().baseUrl,
    });
    lease = barrier.lease;
    console.log(
      '[Teams actual document writer retirement]',
      JSON.stringify({
        closedSockets: barrier.closedSockets,
        blockedPublications: barrier.blockedPublications,
        refusedUpgrades: barrier.refusedUpgrades,
      }),
    );
    if (barrier.closedSockets !== 2)
      throw new Error('The actual selected writer ends did not both retire');
    const auth = await driver.execute(async (api: string) => {
      const response = await fetch(`${api}/auth/session`, {
        credentials: 'include',
        signal: AbortSignal.timeout(10000),
      });
      const status = response.status;
      await response.body?.cancel();
      return status;
    }, origin.origin);
    if (auth !== 200)
      throw new Error(
        `Transport fault did not preserve the actual authenticated session: HTTP ${auth}`,
      );
    return { restore, barrier, status: () => command('status', { lease }) };
  } catch (error) {
    await restore();
    throw error;
  }
}

/** Run the installed plugin through its ordinary visible public control. */
export async function runTeamsAuthorityPlugin(): Promise<void> {
  await teamsUi().click('Run Golden universal plugin');
}

export { blockTeamsHandoffScripts } from '../../services/authStack/documentTransportFaultProxy.ts';

/** Single upstream native HTML handoff; automatic launch is blocked before its headers reach owned Chrome. */
export async function captureTeamsNativeProviderCallback(
  driver: TeamsBrowser,
  apiOrigin: string,
) {
  const callback = new URL('/auth/oidc/local/callback', apiOrigin);
  const key = `task19-native-csp-${randomUUID()}`;
  const controlOrigin = process.env[DOCUMENT_FAULT_ORIGIN_ENV],
    capability = process.env[DOCUMENT_FAULT_KEY_ENV];
  if (
    !controlOrigin ||
    !capability ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(controlOrigin) ||
    !/^[a-f0-9]{64}$/.test(capability) ||
    callback.protocol !== 'http:' ||
    callback.hostname !== 'localhost'
  )
    throw new Error(
      'Native handoff requires the selected owned loopback proxy',
    );
  const control = async (path: string, body: unknown) => {
    const response = await fetch(`${controlOrigin}/handoff/${path}`, {
      method: 'POST',
      headers: {
        'x-crystal-e2e-fault-key': capability,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TEAMS_TIMEOUT),
    });
    if (!response.ok)
      throw new Error(`Owned handoff control rejected (${response.status})`);
    return (await response.json()) as Record<string, unknown>;
  };
  let alive = true,
    browserRetired = false,
    lease: string | undefined;
  let cleanupStarted = false;
  let primary: Error | undefined;
  let browserClosePromise: Promise<void> | undefined;
  let resolve!: (value: string) => void, reject!: (error: Error) => void;
  const captured = new Promise<string>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  void captured.catch(() => {});
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const field = (value: unknown, name: string): unknown =>
    value !== null && typeof value === 'object'
      ? Reflect.get(value, name)
      : undefined;
  const enforced = async (path: string) =>
    driver.waitUntil(
      async () => {
        if (!alive) return false;
        try {
          return await driver.execute(
            (ownedKey: string, expectedPath: string) => {
              const events = Reflect.get(window, ownedKey);
              return (
                location.pathname === expectedPath &&
                Array.isArray(events) &&
                events.some(
                  (event) =>
                    event.disposition === 'enforce' &&
                    event.blockedURI === 'inline' &&
                    event.effectiveDirective === 'script-src',
                )
              );
            },
            key,
            path,
          );
        } catch (error) {
          if (
            error instanceof Error &&
            /execution contexts cleared/.test(error.message)
          )
            return false;
          throw error;
        }
      },
      {
        timeout: TEAMS_TIMEOUT,
        timeoutMsg:
          'Actual Chrome must enforce the original response script policy before native dispatch',
      },
    );
  const closeBrowser = () =>
    (browserClosePromise ??= (async () => {
      if (!browserRetired) {
        await driver.browserClose({});
        browserRetired = true;
      }
    })());
  const failure = async (error: unknown) => {
    primary ??=
      error instanceof Error ? error : new Error('Owned native handoff failed');
    alive = false;
    clearTimeout(deadline);
    driver.off('network.responseStarted', responseEvent);
    reject(primary);
    try {
      await closeBrowser();
    } catch {
      console.log(
        '[Teams handoff cleanup] owned Chrome close failed; denied tuple remains',
      );
    }
  };
  const responseEvent = (event: unknown) => {
    if (!alive || !lease) return;
    const request = field(event, 'request'),
      url = field(request, 'url');
    if (typeof url !== 'string') return;
    let actual: URL;
    try {
      actual = new URL(url);
    } catch {
      return;
    }
    if (
      actual.origin !== callback.origin ||
      actual.pathname !== callback.pathname
    )
      return;
    void (async () => {
      if (field(field(event, 'response'), 'status') !== 200)
        throw new Error('Actual native handoff is not HTTP 200');
      await enforced(callback.pathname);
      const heading = await driver.$('#page-title');
      await heading.waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      if ((await heading.getText()) !== 'Continue in Crystal')
        throw new Error('Actual native handoff heading disagrees');
      const anchors = await driver.$$('a#open-crystal').getElements();
      if (anchors.length !== 1 || !(await anchors[0]!.isDisplayed()))
        throw new Error(
          'Actual native handoff requires one visible Open Crystal anchor',
        );
      const href = await anchors[0]!.getAttribute('href');
      if (!href) throw new Error('Actual native handoff has no callback');
      const target = new URL(href),
        code = target.searchParams.get('code');
      if (
        !/^crystal-auth-dev-[a-z0-9]{1,32}:$/.test(target.protocol) ||
        target.host !== 'callback' ||
        target.username ||
        target.password ||
        target.hash ||
        [...target.searchParams.keys()].join(',') !== 'code' ||
        !code ||
        code.length > 512
      )
        throw new Error(
          'Actual native callback left the exact supported shape',
        );
      if (alive) {
        clearTimeout(deadline);
        resolve(target.href);
      }
    })().catch((error) => failure(error));
  };
  const close = async () => {
    if (cleanupStarted) return;
    cleanupStarted = true;
    alive = false;
    clearTimeout(deadline);
    driver.off('network.responseStarted', responseEvent);
    try {
      if (lease) await control('retire', { lease });
      // Denied fingerprints remain until this exact isolated Chrome is confirmed closed.
      await closeBrowser();
      if (lease) await control('browser-closed', { lease });
    } catch (error) {
      if (!primary) throw error;
      console.log(
        '[Teams handoff cleanup] owned cleanup incomplete; denied tuple remains',
      );
    } finally {
      reject(primary ?? new Error('Native handoff capture retired'));
    }
  };
  try {
    const context = await driver.getWindowHandle();
    await driver.scriptAddPreloadScript({
      contexts: [context],
      functionDeclaration: `() => {const key=${JSON.stringify(key)};const events=[];Reflect.set(window,key,events);window.addEventListener('securitypolicyviolation',event=>{if(events.length<4&&event.disposition==='enforce'&&event.blockedURI==='inline'&&/^script-src/.test(event.effectiveDirective))events.push({disposition:'enforce',blockedURI:'inline',effectiveDirective:'script-src'});});}`,
    });
    await driver.sessionSubscribe({ events: ['network.responseStarted'] });
    driver.on('network.responseStarted', responseEvent);
    const fixture = await control('preflight', {});
    if (typeof fixture.url !== 'string')
      throw new Error('Missing owned benign preflight');
    const preflight = new URL(fixture.url);
    if (
      preflight.origin !== callback.origin ||
      preflight.pathname !== '/__e2e/native-handoff-preflight' ||
      preflight.search ||
      preflight.hash
    )
      throw new Error('Foreign benign fixture');
    await driver.browsingContextNavigate({
      context,
      url: preflight.href,
      wait: 'none',
    });
    await enforced(preflight.pathname);
    await driver.waitUntil(
      async () => {
        try {
          return await driver.execute(
            () =>
              document.querySelector('h1')?.textContent ===
              'Benign native handoff preflight',
          );
        } catch (error) {
          if (
            error instanceof Error &&
            /execution contexts cleared/.test(error.message)
          )
            return false;
          throw error;
        }
      },
      { timeout: TEAMS_TIMEOUT },
    );
    if (
      await driver.execute(
        () => Reflect.get(window, 'task19PreflightExecuted') === true,
      )
    )
      throw new Error(
        'Benign nonce script executed despite native transport policy',
      );
    console.log(
      '[Teams native handoff preflight]',
      JSON.stringify({
        actualInlineEnforcement: true,
        nonceScriptBlocked: true,
        nativeActivation: false,
      }),
    );
    return {
      captured,
      close,
      async armCurrentAttempt(consentDriver: TeamsBrowser) {
        if (!alive || lease || consentDriver !== driver)
          throw new Error('Foreign or retired native consent profile');
        const current = await consentDriver.getWindowHandle();
        if (current !== context)
          throw new Error('Native consent left its owned browser context');
        const { cookies } = await consentDriver.storageGetCookies({
          partition: { type: 'context', context },
        });
        const read = (name: string) => {
          const matches = cookies.filter(
            (cookie) => cookie.name === name && cookie.domain === 'localhost',
          );
          if (
            matches.length !== 1 ||
            !matches[0]!.httpOnly ||
            matches[0]!.value.type !== 'string'
          )
            throw new Error('Missing or ambiguous actual HttpOnly OIDC cookie');
          let value: string;
          try {
            value = decodeURIComponent(matches[0]!.value.value);
          } catch {
            throw new Error('Malformed actual OIDC cookie');
          }
          if (!value || value.length > 16384)
            throw new Error('Invalid actual OIDC cookie length');
          return fingerprintDocumentCredential(capability, value);
        };
        const admitted = await control('activate', {
          nonceFingerprint: read('crystal_oidc_nonce'),
          verifierFingerprint: read('crystal_oidc_verifier'),
        });
        if (
          typeof admitted.lease !== 'string' ||
          !/^[a-f0-9-]{36}$/.test(admitted.lease)
        )
          throw new Error('Invalid owned native tuple lease');
        lease = admitted.lease;
        deadline = setTimeout(() => {
          void failure(
            new Error('Owned native handoff reached its bounded deadline'),
          );
        }, TEAMS_TIMEOUT);
      },
    };
  } catch (error) {
    primary ??=
      error instanceof Error
        ? error
        : new Error('Owned native handoff initialization failed');
    try {
      await close();
    } catch {}
    throw error;
  }
}

/** Actor-specific passive catalog/visible-state evidence; credentials and query secrets never leave the page. */
export async function captureTeamsCatalogFailure(
  driver: TeamsBrowser,
  apiOrigin: string,
  resource: { kind: 'project' | 'team'; id: string },
  label: string,
) {
  const evidence = await driver
    .execute(
      async (
        origin: string,
        selection: { kind: 'project' | 'team'; id: string },
      ) => {
        const sessionResponse = await fetch(`${origin}/auth/session`, {
          credentials: 'include',
          signal: AbortSignal.timeout(15000),
        });
        if (!sessionResponse.ok)
          return {
            sessionStatus: sessionResponse.status,
            body: document.body.innerText,
          };
        const session = await sessionResponse.json();
        const path =
          selection.kind === 'project'
            ? '/rpc/catalog/projects/get'
            : '/rpc/teams/get';
        const input =
          selection.kind === 'project'
            ? { projectId: selection.id }
            : { teamId: selection.id };
        const response = await fetch(`${origin}${path}`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'x-crystal-csrf': session.csrfToken,
          },
          body: JSON.stringify({ json: input }),
          signal: AbortSignal.timeout(15000),
        });
        const hash = await crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(session.principal.userId),
        );
        return {
          sessionStatus: sessionResponse.status,
          actorHash: Array.from(new Uint8Array(hash), (n) =>
            n.toString(16).padStart(2, '0'),
          ).join(''),
          resourceStatus: response.status,
          resource: await response.json(),
          path: location.pathname,
          body: document.body.innerText,
        };
      },
      apiOrigin,
      resource,
    )
    .catch(() => ({ observationUnavailable: true }));
  console.log(`[Teams catalog evidence ${label}]`, JSON.stringify(evidence));
  await driver
    .saveScreenshot(`/tmp/task19-${label}-${Date.now()}.png`)
    .catch(() => {
      console.warn(`[Teams catalog evidence ${label}] screenshot unavailable`);
    });
}
