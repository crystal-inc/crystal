/** Every desktop ships the public MCP relay and uses a pinned Node runtime. */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeThirdPartyLicenses } from '@repo/third-party-licenses';

import { buildInvocation, desktopTarget } from './desktop.ts';

const target = desktopTarget();
writeThirdPartyLicenses({
  repoRoot: resolve(
    fileURLToPath(import.meta.url),
    '..',
    '..',
    '..',
    '..',
    '..',
  ),
  cargo: {
    manifestDirectory: 'apps/native/src-tauri',
    targets: target
      ? [target]
      : ['aarch64-apple-darwin', 'x86_64-apple-darwin'],
  },
  pnpmFilters: ['native...', '@crystal/mcp...'],
  noticeDirectories: ['apps/native/third-party-notices'],
  run:
    process.platform === 'win32'
      ? (command, args, cwd) => {
          const invocation = buildInvocation(command, args);
          return execFileSync(invocation.executable, invocation.args, {
            cwd,
            encoding: 'utf8',
            maxBuffer: 256 * 1024 * 1024,
          });
        }
      : undefined,
  destination: 'apps/native/src-tauri/resources/THIRD_PARTY_LICENSES',
});
