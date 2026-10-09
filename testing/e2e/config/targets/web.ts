import { join } from 'node:path';

import type { StaticServerOptions } from '@wdio/static-server-service';
import { SevereServiceError } from 'webdriverio';

import {
  configureTarget,
  WEB_TARGET,
  webAppBuildOutputPath,
} from '../../harness/core/runtime/target.ts';
import { configureExecution } from '../../harness/core/runtime/execution.ts';
import {
  configureAutomationProfile,
  WEB_CHROMIUM_PROFILE,
} from '../../harness/core/runtime/automationProfile.ts';
import { createWdioConfig } from '../createWdioConfig.ts';
import {
  createExecutionContext,
  createTargetExecutionProfile,
} from '../executionProfile.ts';
import {
  composeSessionConfig,
  resolveRemoteSession,
} from '../remoteProvider.ts';
import { parseProfileScope } from '../profileScope.ts';
import {
  historyNavigationFallback,
  resolveWebE2EServer,
} from '../webServer.ts';
import {
  prepareE2EAccount,
  readE2EAccount,
  specEntriesNeedE2EAccount,
  type PreparedE2EAccount,
} from '../e2eAccount.ts';
import {
  specEntriesUseTeams,
  specEntriesUseDocumentTransportFault,
} from '../suites.ts';
import { signInPage } from '../../harness/core/lifecycle/signIn.ts';
import { FILE_OUTPUT_DIR } from '../../harness/core/files.ts';
import {
  provisionTestAccount,
  startAuthStack,
} from '../../services/authStack/index.ts';

/** An explicit test fixture mode is immutable for the lifetime of its owned stack. */
export function resolveTeamsLocalOidc(
  env: Readonly<Record<string, string | undefined>>,
  selectedTeams: boolean,
): boolean | Readonly<{ coop: 'same-origin' | 'same-origin-allow-popups' }> {
  if (!selectedTeams) return false;
  const coop = env.CRYSTAL_E2E_LOCAL_OIDC_COOP;
  if (coop === undefined) return true;
  if (coop !== 'same-origin' && coop !== 'same-origin-allow-popups')
    throw new Error(
      'CRYSTAL_E2E_LOCAL_OIDC_COOP must be same-origin or same-origin-allow-popups',
    );
  return { coop };
}

const target = configureTarget(WEB_TARGET);
const automationProfile = configureAutomationProfile(
  target,
  WEB_CHROMIUM_PROFILE,
);
const remote = resolveRemoteSession();
export const execution = configureExecution(
  createExecutionContext(
    createTargetExecutionProfile(target, automationProfile, {
      deviceName: process.env.CRYSTAL_WEB_DEVICE ?? 'Chromium',
      osVersion: process.env.CRYSTAL_WEB_VERSION ?? 'managed',
      execution: remote === null ? 'local' : 'remote',
    }),
  ),
);
const profileScope = parseProfileScope(process.argv);
const baseConfig = createWdioConfig(
  target,
  automationProfile,
  execution,
  profileScope,
);
const webServer = resolveWebE2EServer();
const staticServerOptions = {
  folders: [
    {
      mount: '/',
      path: webAppBuildOutputPath(),
    },
  ],
  middleware: [
    {
      mount: '/',
      // The service's typings declare `middleware` a string, but it hands the value straight
      // to `express().use(mount, middleware)`, which needs the function.
      middleware: historyNavigationFallback(
        join(webAppBuildOutputPath(), 'index.html'),
      ) as unknown as string,
    },
  ],
  port: webServer.port,
} satisfies StaticServerOptions;
const capabilities = {
  browserName: 'chrome',
  // BiDi is an intentional platform boundary: visual emulation and future
  // event-driven diagnostics depend on it. Do not switch this target to
  // `wdio:enforceWebDriverClassic` / Classic `performActions` just to avoid
  // browser chrome. The harness pins the logical application viewport through
  // BiDi, independently from changes to the surrounding Chrome window.
  webSocketUrl: true,
  'goog:chromeOptions': {
    // `--force-color-profile=srgb` is what makes a pixel assertion mean the same
    // thing on every machine. A screenshot is colour-managed: Chrome converts
    // the framebuffer into the DISPLAY's profile, so the same magenta comes back
    // as different bytes on a wide-gamut laptop than on an sRGB monitor, and a
    // constant computed from the paint model matches neither. Measured here:
    // a fill of (51,102,255) under a 20% white overlay composites to
    // (92,133,255) and was read back as (101,132,247).
    //
    // It also settles a disagreement between our two profiles: `macos-embedded`
    // samples the renderer's own buffer through `crystalSampleRendererPixel`, so
    // it never had this transform. Without the flag the two targets read the
    // same paint as different colours, and a spec asserting one constant on
    // both could only ever be right on one of them.
    args: ['--window-size=1200,800', '--force-color-profile=srgb'],
    // A product export is a browser download. Landing it in the harness's
    // export OUTPUT directory, without a save prompt, is what lets a file spec
    // assert the file appeared through `listExportedFiles()`. A LOCAL browser
    // only: a remote session downloads on its own machine, where this path
    // means nothing, and a spec waiting for the file would time out.
    prefs: {
      'download.default_directory': FILE_OUTPUT_DIR,
      'download.prompt_for_download': false,
    },
  },
} satisfies WebdriverIO.Capabilities;
export const session = composeSessionConfig({ remote, capabilities });

const initializeWorker = baseConfig.before;
if (typeof initializeWorker !== 'function') {
  throw new Error(
    'The shared WDIO config must initialize each worker with one before hook',
  );
}
// Held by the launcher between onPrepare and onComplete; null when the run needed no account.
let e2eAccount: PreparedE2EAccount | null = null;
const diagnosticRequests = new Set<string>();

export const config: WebdriverIO.Config = {
  ...baseConfig,
  ...session.connection,
  baseUrl: webServer.baseUrl,
  services: [
    ...(baseConfig.services ?? []),
    ['static-server', staticServerOptions],
  ],
  capabilities: session.capabilities,
  async onPrepare(launcherConfig): Promise<void> {
    try {
      e2eAccount = await prepareE2EAccount({
        specs: launcherConfig.specs ?? [],
        remote: remote !== null,
        env: process.env,
        start: () =>
          startAuthStack({
            teams: specEntriesUseTeams(launcherConfig.specs ?? []),
            documentTransportFault: specEntriesUseDocumentTransportFault(
              launcherConfig.specs ?? [],
            ),
            localOidc: resolveTeamsLocalOidc(
              process.env,
              specEntriesUseTeams(launcherConfig.specs ?? []),
            ),
            // The server's stdout is one JSON line per request for the whole run; a failed
            // start already reports its tail, so the console keeps lifecycle and stderr only.
            log: (line) => {
              if (
                process.env.CRYSTAL_E2E_SERVER_REQUEST_DIAGNOSTICS === 'true' &&
                line.startsWith('server stdout:')
              ) {
                try {
                  const item = JSON.parse(line.slice('server stdout:'.length));
                  const path =
                    typeof item.req?.url === 'string'
                      ? new URL(item.req.url, 'http://localhost').pathname
                      : undefined;
                  if (
                    path?.startsWith('/rpc/teams/') ||
                    path?.startsWith('/rpc/catalog/') ||
                    path === '/rpc/profile/get'
                  ) {
                    diagnosticRequests.add(item.reqId);
                    console.log(
                      `[scoped request] ${JSON.stringify({ time: item.time, reqId: item.reqId, path, method: item.req?.method })}`,
                    );
                  } else if (
                    diagnosticRequests.has(item.reqId) &&
                    item.res?.statusCode
                  )
                    console.log(
                      `[scoped response] ${JSON.stringify({ time: item.time, reqId: item.reqId, status: item.res.statusCode, responseTime: item.responseTime })}`,
                    );
                } catch {
                  /* Only parse existing JSON request diagnostics. */
                }
              }
              if (!line.startsWith('server stdout:')) {
                console.log(`[auth stack] ${line}`);
              }
            },
          }),
        provision: provisionTestAccount,
      });
    } catch (error) {
      // WDIO logs and swallows an ordinary error thrown by onPrepare and starts the workers
      // anyway; only a SevereServiceError stops the run before every spec fails on its own.
      throw new SevereServiceError(
        `E2E auth stack: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  },
  async onComplete(): Promise<void> {
    // WDIO runs onComplete after failed specs too, so the containers and server never
    // outlive a red run.
    await e2eAccount?.stop();
    e2eAccount = null;
  },
  async before(capabilities, specs, browser): Promise<void> {
    await initializeWorker(capabilities, specs, browser);
    // Workers with retained product specs sign in to the static E2E server.
    if (specEntriesNeedE2EAccount(specs)) {
      await signInPage(readE2EAccount());
    }
  },
};
