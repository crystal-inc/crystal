import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  NATIVE_E2E_APP_DATA,
  type NativeAppDataIsolation,
} from './nativeAppDataIsolation.ts';

export const E2E_WORKSPACE_DIGEST_PLIST_KEY = 'CrystalE2EWorkspaceDigest';

interface NativeBundleDeps {
  readonly readFile?: (path: string) => string;
}

function plistValue(plist: string, key: string): string | undefined {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(
    `<key>\\s*${escapedKey}\\s*</key>\\s*<string>\\s*([^<]+?)\\s*</string>`,
    'u',
  ).exec(plist)?.[1];
}

export function nativeAppBundleIdentifier(
  workspaceRoot: string,
  deps: Readonly<NativeBundleDeps> = {},
): string {
  const configPath = join(
    resolve(workspaceRoot),
    'apps',
    'native',
    'src-tauri',
    'tauri.conf.json',
  );
  const config = JSON.parse(
    (deps.readFile ?? ((path) => readFileSync(path, 'utf8')))(configPath),
  ) as { readonly identifier?: unknown };
  if (
    typeof config.identifier !== 'string' ||
    !/^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/u.test(config.identifier)
  ) {
    throw new Error('Native Tauri config requires a valid bundle identifier');
  }
  return config.identifier;
}

export function nativeE2EInfoPlist(
  isolation: Readonly<NativeAppDataIsolation>,
): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0"><dict>',
    '<key>CFBundleIconName</key><string>CrystalIcon</string>',
    `<key>${E2E_WORKSPACE_DIGEST_PLIST_KEY}</key><string>${isolation.workspaceDigest}</string>`,
    '</dict></plist>',
    '',
  ].join('\n');
}

export function nativeE2EAppBundlePath(
  isolation: Readonly<NativeAppDataIsolation>,
): string {
  return join(
    resolve(tmpdir(), 'crystal-e2e-app-bundles'),
    isolation.workspaceDigest,
    'Crystal.app',
  );
}

export function assertPackagedNativeBundle(
  appBundlePath: string,
  expectedBundleIdentifier: string,
  isolation: Readonly<NativeAppDataIsolation>,
  deps: Readonly<NativeBundleDeps> = {},
): void {
  const infoPlistPath = join(appBundlePath, 'Contents', 'Info.plist');
  let plist: string;
  try {
    plist = (deps.readFile ?? ((path) => readFileSync(path, 'utf8')))(
      infoPlistPath,
    );
  } catch {
    throw new Error(
      `Native E2E bundle cannot be verified; rebuild with pnpm e2e:build:macos (${infoPlistPath})`,
    );
  }
  if (
    plistValue(plist, 'CFBundleIdentifier') !== expectedBundleIdentifier ||
    plistValue(plist, E2E_WORKSPACE_DIGEST_PLIST_KEY) !==
      isolation.workspaceDigest
  ) {
    throw new Error(
      `Native E2E bundle is stale or belongs to another worktree; rebuild with pnpm e2e:build:macos (${infoPlistPath})`,
    );
  }
}

const currentRepoRoot = resolve(
  fileURLToPath(new URL('../..', import.meta.url)),
);

export const NATIVE_APP_BUNDLE_ID = nativeAppBundleIdentifier(currentRepoRoot);
export const NATIVE_E2E_APP_BUNDLE_PATH =
  nativeE2EAppBundlePath(NATIVE_E2E_APP_DATA);
