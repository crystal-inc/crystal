/**
 * The notices file the web app serves at `/THIRD_PARTY_LICENSES.txt`. Nothing in the UI
 * shows it. The app distributes:
 * - the Rust crates render-core compiles into its WebAssembly build;
 * - the production npm packages of the web app;
 * - the shared bundled software (`@repo/third-party-licenses`): the libraries compiled into
 *   Skia, the Emscripten runtime and the fonts.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeThirdPartyLicenses } from '@repo/third-party-licenses';

writeThirdPartyLicenses({
  repoRoot: resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..'),
  cargo: {
    manifestDirectory: 'packages/render-core',
    targets: ['wasm32-unknown-emscripten'],
  },
  pnpmFilters: ['web...'],
  destination: 'apps/web/public/THIRD_PARTY_LICENSES.txt',
});
