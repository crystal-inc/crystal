import { spawnSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface SymbolConfig {
  readonly org: string;
  readonly project: string;
  readonly release: string;
}

/** A token opts a release build into symbol upload; partial configuration is an error. */
export function symbolConfig(env: NodeJS.ProcessEnv): SymbolConfig | undefined {
  if (env.SENTRY_AUTH_TOKEN === undefined) return undefined;
  for (const key of [
    'SENTRY_AUTH_TOKEN',
    'SENTRY_ORG',
    'SENTRY_PROJECT',
    'VITE_APP_BUILD',
  ] as const) {
    if (!env[key]?.trim()) throw new Error(`Symbol upload requires ${key}`);
  }
  return {
    org: env.SENTRY_ORG!,
    project: env.SENTRY_PROJECT!,
    release: env.VITE_APP_BUILD!,
  };
}

function runCli(args: string[], env: NodeJS.ProcessEnv, cli: string): void {
  const result = spawnSync(cli, args, { env, stdio: 'inherit' });
  if (result.error || result.status !== 0)
    throw new Error('Sentry symbol command failed');
}

function mapFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return mapFiles(path);
    return entry.isFile() && entry.name.endsWith('.map') ? [path] : [];
  });
}

export function uploadSourceMaps(
  directory: string,
  env: NodeJS.ProcessEnv = process.env,
  cli = resolve('node_modules/.bin/sentry-cli'),
): void {
  const config = symbolConfig(env);
  if (!config) return;
  const maps = mapFiles(directory);
  if (maps.length === 0)
    throw new Error('Symbol upload requires generated source maps');
  runCli(['sourcemaps', 'inject', directory], env, cli);
  runCli(
    [
      'sourcemaps',
      'upload',
      '--strict',
      '--org',
      config.org,
      '--project',
      config.project,
      '--release',
      config.release,
      directory,
    ],
    env,
    cli,
  );
  for (const map of maps) rmSync(map);
}

/** Called by both frontend builds after files are emitted, before packaging. */
export function analyticsSymbolsPlugin() {
  let outDir = '';
  let enabled = false;
  let cli = '';
  let buildFailed = false;
  return {
    name: 'crystal-analytics-symbols',
    apply: 'build' as const,
    config(_config: unknown, context: { mode: string }) {
      if (context.mode !== 'production') return;
      enabled = symbolConfig(process.env) !== undefined;
      if (enabled) return { build: { sourcemap: 'hidden' as const } };
    },
    configResolved(config: { root: string; build: { outDir: string } }) {
      outDir = resolve(config.root, config.build.outDir);
      cli = resolve(config.root, '../../node_modules/.bin/sentry-cli');
    },
    buildEnd(error?: Error | null) {
      buildFailed = Boolean(error);
    },
    closeBundle() {
      if (enabled && !buildFailed) uploadSourceMaps(outDir, process.env, cli);
    },
  };
}
