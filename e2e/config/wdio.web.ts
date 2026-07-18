import { resolve } from "node:path";

import type { StaticServerOptions } from "@wdio/static-server-service";

import { configureTarget, WEB_TARGET } from "../harness/core/target.js";
import { configureExecution } from "../harness/core/execution.js";
import { createWdioConfig, repoRoot } from "./createWdioConfig.js";
import {
  createExecutionContext,
  createTargetExecutionProfile,
} from "./executionProfile.js";

const target = configureTarget(WEB_TARGET);
export const execution = configureExecution(
  createExecutionContext(
    createTargetExecutionProfile(target, {
      deviceName: process.env.GLAZE_WEB_DEVICE ?? "Chromium",
      osVersion: process.env.GLAZE_WEB_VERSION ?? "managed",
      execution: "local",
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

export const config: WebdriverIO.Config = {
  ...baseConfig,
  baseUrl: "http://127.0.0.1:4173",
  services: [
    ...(baseConfig.services ?? []),
    ["static-server", staticServerOptions],
  ],
  capabilities: [
    {
      browserName: "chrome",
      webSocketUrl: true,
      "goog:chromeOptions": {
        args: ["--window-size=1200,800"],
      },
    },
  ],
};
