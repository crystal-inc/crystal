import { resolve } from "node:path";

import type { StaticServerOptions } from "@wdio/static-server-service";

import {
  configureTarget,
  WEB_TARGET,
} from "../../harness/core/runtime/target.ts";
import { configureExecution } from "../../harness/core/runtime/execution.ts";
import { createWdioConfig, repoRoot } from "../createWdioConfig.ts";
import {
  createExecutionContext,
  createTargetExecutionProfile,
} from "../executionProfile.ts";
import {
  composeSessionConfig,
  resolveRemoteSession,
} from "../remoteProvider.ts";

const target = configureTarget(WEB_TARGET);
const remote = resolveRemoteSession();
export const execution = configureExecution(
  createExecutionContext(
    createTargetExecutionProfile(target, {
      deviceName: process.env.GLAZE_WEB_DEVICE ?? "Chromium",
      osVersion: process.env.GLAZE_WEB_VERSION ?? "managed",
      execution: remote === null ? "local" : "remote",
    }),
  ),
);
const baseConfig = createWdioConfig(target, execution);
const staticServerOptions = {
  folders: [
    {
      mount: "/",
      path: resolve(repoRoot, "apps/web/dist"),
    },
  ],
  port: 4173,
} satisfies StaticServerOptions;
const capabilities = {
  browserName: "chrome",
  webSocketUrl: true,
  "goog:chromeOptions": {
    args: ["--window-size=1200,800"],
  },
} satisfies WebdriverIO.Capabilities;
export const session = composeSessionConfig({ remote, capabilities });

export const config: WebdriverIO.Config = {
  ...baseConfig,
  ...session.connection,
  baseUrl: "http://127.0.0.1:4173",
  services: [
    ...(baseConfig.services ?? []),
    ["static-server", staticServerOptions],
  ],
  capabilities: session.capabilities,
};
