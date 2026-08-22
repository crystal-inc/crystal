import type { StaticServerOptions } from '@wdio/static-server-service';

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
import { resolveWebE2EServer } from '../webServer.ts';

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
  },
} satisfies WebdriverIO.Capabilities;
export const session = composeSessionConfig({ remote, capabilities });

export const config: WebdriverIO.Config = {
  ...baseConfig,
  ...session.connection,
  baseUrl: webServer.baseUrl,
  services: [
    ...(baseConfig.services ?? []),
    ['static-server', staticServerOptions],
  ],
  capabilities: session.capabilities,
};
