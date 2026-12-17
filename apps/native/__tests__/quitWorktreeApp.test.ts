import {
  execFile,
  execFileSync,
  spawn,
  type ChildProcess,
} from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const quitScript = fileURLToPath(
  new URL('../scripts/dev/quit-worktree-app.swift', import.meta.url),
);

describe.skipIf(process.platform !== 'darwin')(
  'native dev app termination',
  () => {
    let directory: string;
    let executable: string;

    beforeAll(() => {
      directory = mkdtempSync(join(tmpdir(), 'crystal-native-quit-'));
      executable = join(directory, 'QuitProbe');
      execFileSync('swiftc', [
        fileURLToPath(new URL('./_quitWorktreeApp.swift', import.meta.url)),
        '-o',
        executable,
      ]);
      // On a fresh machine swiftc first builds the Clang module cache for
      // AppKit and Foundation: about 11 s single-threaded on an idle Apple
      // Silicon Mac (under 2 s once warm), several times that on a CI runner
      // shared with the other test workers.
    }, 120_000);

    afterAll(() => {
      if (directory) rmSync(directory, { recursive: true, force: true });
    });

    async function launchProbe(behavior: 'quit' | 'refuse' = 'quit') {
      const identifier = `com.crystal.quit-probe.${randomUUID()}`;
      const bundle = join(directory, `${identifier}.app`, 'Contents');
      const binary = join(bundle, 'MacOS', 'QuitProbe');
      const ready = join(bundle, 'ready');
      mkdirSync(join(bundle, 'MacOS'), { recursive: true });
      cpSync(executable, binary);
      writeFileSync(
        join(bundle, 'Info.plist'),
        `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${identifier}</string>
<key>CFBundleExecutable</key><string>QuitProbe</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSUIElement</key><true/>
</dict></plist>`,
      );
      const process = spawn(binary, [ready, behavior], { stdio: 'ignore' });
      const exited = new Promise<{
        code: number | null;
        signal: NodeJS.Signals | null;
      }>((resolve, reject) => {
        process.once('error', reject);
        process.once('exit', (code, signal) => resolve({ code, signal }));
      });
      const deadline = Date.now() + 5000;
      while (
        !existsSync(ready) &&
        Date.now() < deadline &&
        process.exitCode === null
      ) {
        await delay(20);
      }
      if (!existsSync(ready)) {
        await stopProbe(process, exited);
        throw new Error('The AppKit quit probe did not finish launching');
      }
      return { identifier, process, exited };
    }

    async function stopProbe(process: ChildProcess, exited: Promise<unknown>) {
      if (process.exitCode === null && process.signalCode === null)
        process.kill('SIGKILL');
      await exited;
    }

    it('confirms a graceful quit without terminating another app', async () => {
      const target = await launchProbe();
      try {
        const other = await launchProbe();
        try {
          const result = await run('swift', [quitScript, target.identifier], {
            timeout: 15_000,
          });
          expect(result.stderr).toBe('');
          await expect(target.exited).resolves.toEqual({
            code: 0,
            signal: null,
          });
          expect(other.process.exitCode).toBeNull();
          expect(other.process.signalCode).toBeNull();
        } finally {
          await stopProbe(other.process, other.exited);
        }
      } finally {
        await stopProbe(target.process, target.exited);
      }
    }, 30_000);

    it('blocks installation when the app refuses to quit', async () => {
      const target = await launchProbe('refuse');
      try {
        await expect(
          run('swift', [quitScript, target.identifier], { timeout: 15_000 }),
        ).rejects.toMatchObject({
          code: 1,
          stderr: expect.stringContaining('the installed app was not replaced'),
        });
        expect(target.process.exitCode).toBeNull();
        expect(target.process.signalCode).toBeNull();
      } finally {
        await stopProbe(target.process, target.exited);
      }
    }, 30_000);

    it('allows installation when the matching app is not running', async () => {
      await expect(
        run('swift', [quitScript, `com.crystal.quit-probe.${randomUUID()}`], {
          timeout: 15_000,
        }),
      ).resolves.toMatchObject({ stderr: '' });
    }, 30_000);
  },
);
