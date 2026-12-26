import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const source = new URL('../../', import.meta.url);
const tsx = createRequire(import.meta.url).resolve('tsx');
let directory: string;
let executable: string;

before(async () => {
  if (process.platform !== 'darwin') return;
  directory = await mkdtemp(join(tmpdir(), 'crystal-dev-app-shutdown-'));
  executable = join(directory, 'QuitProbe');
  const probeSource = join(directory, 'QuitProbe.swift');
  const probe = await readFile(
    new URL('apps/native/__tests__/_quitWorktreeApp.swift', source),
    'utf8',
  );
  await writeFile(
    probeSource,
    probe.replace(
      '"ready".utf8',
      'String(ProcessInfo.processInfo.processIdentifier).utf8',
    ),
  );
  execFileSync('swiftc', [probeSource, '-o', executable], { timeout: 30_000 });
});

after(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function readyPid(path: string): Promise<number> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const value = Number(await readFile(path, 'utf8').catch(() => ''));
    if (value > 0) return value;
    await delay(25);
  }
  throw new Error('AppKit probe did not launch');
}

async function bundle(root: string, identifier: string): Promise<string> {
  const path = join(root, `${identifier}.app`);
  const contents = join(path, 'Contents');
  await mkdir(join(contents, 'MacOS'), { recursive: true });
  await copyFile(executable, join(contents, 'MacOS', 'QuitProbe'));
  await writeFile(
    join(contents, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${identifier}</string>
<key>CFBundleExecutable</key><string>QuitProbe</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSUIElement</key><true/>
</dict></plist>`,
  );
  return path;
}

for (const [signal, behavior] of [
  ['SIGINT', 'quit'],
  ['SIGTERM', 'refuse'],
] as const) {
  test(
    `native:dev:local closes its LaunchServices app after ${signal} (${behavior}) and preserves another slot`,
    { skip: process.platform !== 'darwin', timeout: 30_000 },
    async () => {
      const root = await mkdtemp(join(directory, 'session-'));
      const identifier = `com.crystal.shutdown-probe.${randomUUID()}`;
      const target = await bundle(root, `${identifier}.dev.s18`);
      const otherBundle = await bundle(root, `${identifier}.dev.s19`);
      const ready = join(root, 'target.pid');
      const otherReady = join(root, 'other.pid');
      for (const name of [
        'native-dev.ts',
        'dev-stack.ts',
        'dev-processes.ts',
        'windows-dev-process.ts',
        'pnpm-invocation.ts',
        'bench-workspaces.ts',
        'apps/native/scripts/dev/quit-worktree-app.swift',
      ]) {
        const relative = name.startsWith('apps/') ? name : `scripts/${name}`;
        const input = new URL(relative, source);
        try {
          await mkdir(dirname(join(root, relative)), { recursive: true });
          await copyFile(input, join(root, relative));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      }
      await mkdir(join(root, 'apps/native/src-tauri'), { recursive: true });
      await mkdir(join(root, 'apps/server/local'), { recursive: true });
      await writeFile(
        join(root, 'apps/native/src-tauri/tauri.conf.json'),
        JSON.stringify({ identifier }),
      );
      await writeFile(
        join(root, 'package.json'),
        JSON.stringify({
          type: 'module',
          scripts: {
            // The real script, with tsx resolved from this repository. The session gets
            // no node_modules: pnpm prunes a dependency-less package's node_modules before
            // running a script, and a link here would prune the repository's own.
            'native:dev:local': JSON.parse(
              await readFile(new URL('package.json', source), 'utf8'),
            ).scripts['native:dev:local'].replace(
              '--import tsx ',
              `--import ${tsx} `,
            ),
          },
        }),
      );
      await writeFile(join(root, 'scripts/ensure-links.sh'), 'exit 0\n');
      await writeFile(
        join(root, 'apps/server/local/native-dev.sh'),
        `
set -m
open -W '${target}' --args '${ready}' '${behavior}' </dev/null &
wait "$!"
`,
      );
      const other = spawn(
        join(otherBundle, 'Contents/MacOS/QuitProbe'),
        [otherReady, 'refuse'],
        { stdio: 'ignore' },
      );
      const otherExited = new Promise((resolve) => other.once('exit', resolve));
      const launcher = spawn('pnpm', ['native:dev:local', '--slot', '18'], {
        cwd: root,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      launcher.stdout!.on('data', (data) => {
        output += String(data);
      });
      launcher.stderr!.on('data', (data) => {
        output += String(data);
      });
      const exited = new Promise<{
        code: number | null;
        signal: NodeJS.Signals | null;
      }>((resolve) =>
        launcher.once('exit', (code, signal) => resolve({ code, signal })),
      );
      let targetPid: number | undefined;
      try {
        const otherPid = await readyPid(otherReady);
        targetPid = await readyPid(ready);
        assert.equal(running(targetPid), true);
        // A terminal shortcut signals the foreground group, including pnpm
        // and tsx, rather than just the Node launcher at the end of the chain.
        process.kill(-launcher.pid!, signal);
        const stopped = await Promise.race([
          exited,
          delay(20_000, undefined, { ref: false }).then(() => {
            throw new Error(`Launcher did not stop: ${output}`);
          }),
        ]);
        // pnpm ends on the signal itself while the launcher still closes the app.
        assert.equal(stopped.signal, signal, output);
        const closeDeadline = Date.now() + 20_000;
        while (running(targetPid) && Date.now() < closeDeadline)
          await delay(50);
        assert.equal(
          running(targetPid),
          false,
          `Crystal's window survived launcher shutdown: ${output}`,
        );
        assert.equal(running(otherPid), true, 'Another dev slot was stopped');
      } finally {
        if (targetPid && running(targetPid)) process.kill(targetPid, 'SIGKILL');
        launcher.kill('SIGKILL');
        try {
          process.kill(-launcher.pid!, 'SIGKILL');
        } catch {
          // The foreground group has already exited.
        }
        other.kill('SIGKILL');
        await Promise.all([exited, otherExited]);
      }
    },
  );
}
