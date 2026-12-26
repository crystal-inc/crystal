import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const source = new URL('../', import.meta.url);
const tsx = createRequire(import.meta.url).resolve('tsx');

for (const localAi of [undefined, 'true', 'false']) {
  const prepareBench = localAi === 'true';
  test(`native:dev:hosted preserves Local AI preference: ${localAi ?? 'default'}`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'crystal-hosted-dev-'));
    const bin = join(root, 'bin');
    const log = join(root, 'children.jsonl');
    let launcher: ReturnType<typeof spawn> | undefined;
    try {
      await mkdir(join(root, 'scripts'), { recursive: true });
      await mkdir(join(root, 'apps/native/src-tauri'), { recursive: true });
      await mkdir(bin);
      await writeFile(join(root, 'package.json'), '{"type":"module"}');
      await writeFile(join(root, 'scripts/ensure-links.sh'), 'exit 0\n');
      await writeFile(
        join(root, 'apps/native/src-tauri/tauri.conf.json'),
        '{"identifier":"com.crystal.launcher-test"}',
      );
      for (const name of [
        'native-dev.ts',
        'bench-workspaces.ts',
        'windows-dev-process.ts',
        'pnpm-invocation.ts',
      ]) {
        assert.ok(existsSync(new URL(name, source)));
        await copyFile(new URL(name, source), join(root, 'scripts', name));
      }
      // Keep the launcher under test while replacing network port probes and
      // the Vite readiness fetch, which are unavailable in restricted runners.
      await writeFile(
        join(root, 'scripts/dev-stack.ts'),
        `export const parseSlotArgument = () => 19;
export const resolveLauncherStack = async () => ({
  slot: 19, apiPort: 4911, nativePort: 7072,
  nativeOrigin: 'http://localhost:7072', nativeAppName: 'Crystal 4911',
});
export const devStackEnv = (stack) => ({ CRYSTAL_DEV_STACK: JSON.stringify(stack) });
export const nativeDevIdentifier = (stack, id) => id + '.dev.s' + stack.slot;
export const describeDevStack = () => 'local stack';
`,
      );
      await copyFile(
        new URL('dev-processes.ts', source),
        join(root, 'scripts/dev-processes-impl.ts'),
      );
      await writeFile(
        join(root, 'scripts/dev-processes.ts'),
        `export { ensureDevWorkspaceLinks, spawnDevProcess, watchDevProcess } from './dev-processes-impl.ts';
export const stopDevProcesses = async (children) => {
  for (const child of children) child.kill('SIGTERM');
};
`,
      );
      await writeFile(
        join(root, 'mock-fetch.mjs'),
        'globalThis.fetch = async () => ({ ok: true, body: { cancel: async () => {} } });\n',
      );
      await symlink(
        fileURLToPath(new URL('../node_modules', source)),
        join(root, 'node_modules'),
      );
      await writeFile(
        join(root, 'apps/native/hosted.env'),
        'VITE_API_URL=https://api.example.test\nVITE_NATIVE_AUTH_SCHEME=crystal-auth\n',
      );
      await writeFile(
        join(bin, 'pnpm'),
        `#!/usr/bin/env node
import fs from 'node:fs';
fs.appendFileSync(process.env.MOCK_LOG, JSON.stringify({
  args: process.argv.slice(2),
  api: process.env.VITE_API_URL,
  authScheme: process.env.VITE_NATIVE_AUTH_SCHEME,
  localAi: process.env.VITE_NATIVE_LOCAL_AI,
}) + '\\n');
if (process.argv.includes('dev:macos')) {
  setInterval(() => {}, 1000);
} else {
  setTimeout(() => process.exit(0), 100);
}
`,
      );
      await writeFile(join(bin, 'swift'), '#!/bin/sh\nexit 0\n');
      await chmod(join(bin, 'pnpm'), 0o755);
      await chmod(join(bin, 'swift'), 0o755);

      launcher = spawn(
        process.execPath,
        [
          '--env-file=apps/native/hosted.env',
          '--import',
          tsx,
          '--import',
          './mock-fetch.mjs',
          'scripts/native-dev.ts',
          '--hosted',
          '--slot',
          '19',
          ...(prepareBench ? ['--bench-workspaces'] : []),
        ],
        {
          cwd: root,
          env: {
            ...process.env,
            PATH: `${bin}:${process.env.PATH}`,
            MOCK_LOG: log,
            VITE_NATIVE_LOCAL_AI: localAi,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      let output = '';
      launcher.stdout?.on('data', (data) => {
        output += String(data);
      });
      launcher.stderr?.on('data', (data) => {
        output += String(data);
      });
      const code = await Promise.race([
        new Promise<number | null>((resolve) =>
          launcher!.once('exit', resolve),
        ),
        new Promise<never>((_resolve, reject) => {
          setTimeout(
            () => reject(new Error(`Hosted launcher timed out: ${output}`)),
            10_000,
          ).unref();
        }),
      ]);
      assert.equal(code, 0, output);
      const children = (await readFile(log, 'utf8'))
        .trim()
        .split('\n')
        .map(
          (line) =>
            JSON.parse(line) as {
              args: string[];
              api: string;
              authScheme: string;
              localAi: string;
            },
        );
      const preparation = children.filter(({ args }) =>
        args.includes('scripts/build-bench-workspaces.ts'),
      );
      assert.equal(
        preparation.length,
        Number(prepareBench),
        'benchmark scenes are prepared only when requested',
      );
      const applications = children.filter(
        ({ args }) => !args.includes('scripts/build-bench-workspaces.ts'),
      );
      assert.deepEqual(
        applications
          .map(({ args }) => args)
          .sort((a, b) => a.at(-1)!.localeCompare(b.at(-1)!)),
        [
          ['--filter', 'native', 'dev:macos'],
          ['--filter', 'native', 'dev:native'],
        ],
      );
      assert.ok(
        applications.every(
          ({ api, authScheme, localAi: childLocalAi }) =>
            api === 'https://api.example.test' &&
            authScheme === 'crystal-auth' &&
            childLocalAi === localAi,
        ),
      );
    } finally {
      launcher?.kill('SIGTERM');
      await rm(root, { recursive: true, force: true });
    }
  });
}
