import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isJsonObject } from '@repo/api-contracts/mcp-host/relay';

const workerName = 'mcp-worker.mjs';

export function installedWorker(directory: string) {
  const manifestPath = join(directory, 'manifest.json');
  let fingerprint: string | undefined;
  let digest: string | undefined;
  return {
    async revision() {
      try {
        const file = await stat(manifestPath);
        const current = `${file.ino}:${file.size}:${file.mtimeMs}:${file.ctimeMs}`;
        if (fingerprint === current) return digest;
        const manifest: unknown = JSON.parse(
          await readFile(manifestPath, 'utf8'),
        );
        if (
          !isJsonObject(manifest) ||
          manifest.protocolVersion !== 1 ||
          // Only legacy Mac bundles predate the platform tag. A running bridge may
          // observe an installation replaced for a different CPU during an update.
          (manifest.targetPlatform === undefined
            ? process.platform !== 'darwin' ||
              (manifest.targetArch !== undefined &&
                manifest.targetArch !== process.arch)
            : manifest.targetPlatform !== process.platform ||
              manifest.targetArch !== process.arch) ||
          !isJsonObject(manifest.assets)
        )
          return undefined;
        const value = manifest.assets[workerName];
        digest =
          typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value)
            ? value
            : undefined;
        fingerprint = current;
        return digest;
      } catch {
        // The app updater can briefly remove the installed directory.
        return undefined;
      }
    },
    async stage(revision: string) {
      const source = await readFile(join(directory, workerName));
      const actual =
        'sha256:' + createHash('sha256').update(source).digest('hex');
      if (actual !== revision) throw new Error('MCP_WORKER_DIGEST_MISMATCH');
      // Launch the verified bytes even if another app update races startup.
      const temporary = await mkdtemp(join(tmpdir(), 'crystal-mcp-worker-'));
      const path = join(temporary, workerName);
      const dispose = () => rm(temporary, { recursive: true, force: true });
      try {
        await writeFile(path, source, { mode: 0o600 });
        return { path, dispose };
      } catch (error) {
        await dispose();
        throw error;
      }
    },
  };
}
