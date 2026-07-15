import { resolve } from "node:path";

import type { StaticServerOptions } from "@wdio/static-server-service";

import { targetForConfig } from "../harness/core/target.js";
import { createWdioConfig, repoRoot } from "./createWdioConfig.js";

const target = targetForConfig("web-chromium-wasm");
const baseConfig = createWdioConfig(target);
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
