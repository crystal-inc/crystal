/**
 * The notices file shipped inside Crystal.app (`Contents/Resources/THIRD_PARTY_LICENSES`).
 * Nothing in the UI shows it. The app distributes:
 * - the Rust crates of its manifest for both macOS targets (render-core and the plugin host
 *   are path dependencies, so their crates are included);
 * - the production npm packages of the native frontend and the bundled MCP server;
 * - the shared bundled software (`@repo/third-party-licenses`) and the Node runtime it
 *   installs (`third-party-notices/`).
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeThirdPartyLicenses } from '@repo/third-party-licenses';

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
    targets: ['aarch64-apple-darwin', 'x86_64-apple-darwin'],
  },
  pnpmFilters: ['native...', '@crystal/mcp...'],
  noticeDirectories: ['apps/native/third-party-notices'],
  destination: 'apps/native/src-tauri/resources/THIRD_PARTY_LICENSES',
});
