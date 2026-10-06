import { chromium } from '../../../apps/web/node_modules/@playwright/test/index.mjs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  currentDevStack,
  devStack,
  parseSlotArgument,
} from '../../../scripts/dev-stack.ts';

// Targets the running `pnpm web:dev` stack: the handed-down one, `--slot N`, or slot 0.
const slot = parseSlotArgument(process.argv.slice(2));
const { apiOrigin, webOrigin } =
  slot === undefined ? currentDevStack() : devStack(slot);
const root = fileURLToPath(new URL('../../../', import.meta.url)).replace(
  /\/$/,
  '',
);
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(90_000);
  page.on('pageerror', (error) => console.log('PAGE_ERROR', error.message));
  await page.goto(webOrigin);
  await page.getByRole('link', { name: 'Continue to sign in' }).click();
  await page.getByLabel('Email').fill('designer@crystal.local');
  await page.getByLabel('Password').fill('crystal-dev-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('main', { name: 'Welcome to Crystal' }).waitFor({
    state: 'hidden',
  });
  await page.goto(webOrigin);
  console.log('BROWSER_VERSION', browser.version());
  const cdp = await browser.newBrowserCDPSession();
  for (const fixtureMiB of [1, 3, 10, 127]) {
    const requests = [];
    const listener = (request) => {
      if (request.url().startsWith(`${apiOrigin}/rpc/`)) {
        requests.push({
          method: request.method(),
          path: new URL(request.url()).pathname,
        });
      }
    };
    page.on('request', listener);
    let peakRssMiB = 0;
    let sampling = false;
    const sample = async () => {
      if (sampling) return;
      sampling = true;
      try {
        const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
        const ids = processInfo.map((process) => process.id).join(',');
        const rss = execFileSync('/bin/ps', ['-o', 'rss=', '-p', ids], {
          encoding: 'utf8',
        });
        peakRssMiB = Math.max(
          peakRssMiB,
          rss
            .trim()
            .split(/\s+/)
            .reduce((sum, n) => sum + Number(n), 0) / 1024,
        );
      } finally {
        sampling = false;
      }
    };
    await sample();
    const timer = setInterval(() => void sample(), 100);
    try {
      await cdp.send('Tracing.start', {
        categories:
          'devtools.timeline,blink.user_timing,disabled-by-default-devtools.timeline,disabled-by-default-v8.cpu_profiler',
        transferMode: 'ReturnAsStream',
      });
      const result = await page.evaluate(
        async ({ root, fixtureMiB, apiOrigin }) => {
          const module = (path) => import(`/@fs/${root}/${path}`);
          const base =
            'packages/client/product/src/features/editor/core/workspace/documentSync/';
          const [
            { browserAuthSession: session },
            { createResumableSyncFixture },
            { DocumentSyncOutbox },
            { createTusTransport },
            { DocumentSyncCoordinator, createDocumentSyncHttp },
          ] = await Promise.all([
            module('packages/client/product/src/features/auth/authSession.ts'),
            module(
              'packages/client/product/__tests__/fixtures/resumableSync.ts',
            ),
            module(base + 'outbox.ts'),
            module(base + 'tusTransport.ts'),
            module(base + 'documentSyncCoordinator.ts'),
          ]);
          await session.bootstrap();
          const snapshot = session.getSnapshot();
          if (snapshot.status !== 'authenticated')
            throw new Error(`Auth failed: ${snapshot.status}`);
          const workspaceId = crypto.randomUUID();
          const bytes = await createResumableSyncFixture(
            fixtureMiB,
            workspaceId,
          );
          const authority = {
            baseUrl: apiOrigin,
            session,
            getAccountId: () => snapshot.principal.userId,
          };
          let receipt;
          const coordinator = new DocumentSyncCoordinator({
            ...createDocumentSyncHttp(authority),
            getAccountId: authority.getAccountId,
            outbox: new DocumentSyncOutbox({
              name: `resumable-sync-${workspaceId}`,
            }),
            transport: createTusTransport({
              ...authority,
              getSessionId: () => snapshot.principal.sessionId,
            }),
            onReceipt: (_record, value) => {
              receipt = value;
            },
          });
          const longTasks = [];
          const observer = new PerformanceObserver((list) =>
            longTasks.push(
              ...list.getEntries().map((entry) => ({
                startTime: entry.startTime,
                duration: entry.duration,
              })),
            ),
          );
          observer.observe({ type: 'longtask' });
          await new Promise((resolve) => setTimeout(resolve, 0));
          performance.mark('upload-start');
          const start = performance.now();
          await coordinator.enqueueSeed({
            accountId: snapshot.principal.userId,
            workspaceId,
            bytes,
          });
          await coordinator.resume(snapshot.principal.userId);
          const end = performance.now();
          performance.mark('upload-end');
          await new Promise((resolve) => setTimeout(resolve, 0));
          observer.disconnect();
          if (!receipt) throw new Error('No verified receipt');
          const authorization = await session.getRequestAuthorization();
          const response = await fetch(
            `${apiOrigin}/rpc/documents/${workspaceId}/snapshot?generation=${receipt.generation}&serverSeq=0&digest=${encodeURIComponent(receipt.snapshotDigest)}`,
            {
              credentials: authorization.credentials,
              headers: authorization.headers,
            },
          );
          if (!response.ok) throw new Error(`Reopen HTTP ${response.status}`);
          const reopened = await response.arrayBuffer();
          const digest = [
            ...new Uint8Array(await crypto.subtle.digest('SHA-256', reopened)),
          ]
            .map((n) => n.toString(16).padStart(2, '0'))
            .join('');
          if (
            reopened.byteLength !== bytes.byteLength ||
            digest !== receipt.snapshotDigest.replace(/^sha256:/, '')
          )
            throw new Error('Binary reopen digest or length mismatch');
          return {
            fixtureMiB,
            byteLength: bytes.byteLength,
            elapsedMs: end - start,
            reopened: true,
            longestObservedTaskMs: Math.max(
              0,
              ...longTasks
                .filter(
                  (task) =>
                    task.startTime + task.duration > start &&
                    task.startTime < end,
                )
                .map((task) => task.duration),
            ),
            workspaceId,
          };
        },
        { root, fixtureMiB, apiOrigin },
      );
      const completed = new Promise((resolve) =>
        cdp.once('Tracing.tracingComplete', resolve),
      );
      await cdp.send('Tracing.end');
      const { stream } = await completed;
      let contents = '';
      for (;;) {
        const chunk = await cdp.send('IO.read', { handle: stream });
        contents += chunk.data;
        if (chunk.eof) break;
      }
      await cdp.send('IO.close', { handle: stream });
      const { traceEvents } = JSON.parse(contents);
      const start = traceEvents.find((event) => event.name === 'upload-start');
      const end = traceEvents.find((event) => event.name === 'upload-end');
      if (!start || !end) throw new Error('Upload trace markers missing');
      const selected = traceEvents.filter(
        (event) =>
          event.pid === start.pid &&
          event.tid === start.tid &&
          event.ts + (event.dur ?? 0) >= start.ts &&
          event.ts <= end.ts,
      );
      console.log(
        'UPLOAD_TRACE',
        JSON.stringify(
          selected
            .filter((event) => event.dur > 10000)
            .map((event) => ({
              name: event.name,
              relativeMs: (event.ts - start.ts) / 1000,
              durationMs: event.dur / 1000,
              data: event.args?.data,
            })),
        ),
      );
      for (const event of selected.filter(
        (event) => event.name === 'ProfileChunk',
      )) {
        const nodes = event.args?.data?.cpuProfile?.nodes ?? [];
        console.log(
          'UPLOAD_PROFILE_NODES',
          JSON.stringify(
            nodes.map((node) => ({
              id: node.id,
              parent: node.parent,
              callFrame: node.callFrame,
              hitCount: node.hitCount,
            })),
          ),
        );
      }
      console.log(
        'BROWSER_DIAGNOSTIC',
        JSON.stringify({ ...result, peakRssMiB, requests }),
      );
    } finally {
      clearInterval(timer);
      page.off('request', listener);
    }
  }
} finally {
  await browser.close();
}
