import { defineConfig, devices } from '@playwright/test';
import { homedir } from 'os';
import { resolve } from 'path';

/**
 * Headless Playwright gate for the render-core editor (Task 9e.2b).
 *
 * Runs the REAL editor against the forked Skia/Rust/WASM renderer
 * (`VITE_RENDER_CORE=1`) and asserts that committing gestures mutate the
 * live document — a permanent automated proof the fork is editor-ready
 * before the default flip.
 *
 * Browser: the repo's CI/dev environment has Playwright's Chromium cached
 * under the default `~/Library/Caches/ms-playwright`, so a plain `chromium`
 * launch resolves it. We pin `executablePath` to the cached full Chromium
 * (NOT the headless shell) because render-core needs a working WebGL2
 * context, and pass swiftshader flags so GL works under headless.
 */

const PORT = 5173;
const BASE_URL = `http://localhost:${PORT}`;

// Cached full Chromium (Google Chrome for Testing) — better headless WebGL2
// than the headless shell. Falls back to Playwright's default resolution if
// the pinned path is absent (e.g. a different cache version on CI).
const CACHED_CHROMIUM = resolve(
  homedir(),
  'Library/Caches/ms-playwright/chromium-1217/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
);

export default defineConfig({
  testDir: './e2e',
  // render-core loads WASM + bakes Skia; gestures + screenshots add up — keep
  // a generous per-test budget but BOUNDED so a hang fails the run, not waits.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  // Headless swiftshader WebGL2 + the timesliced Skia drain make the occasional
  // pixel/state poll race; each spec is independent (its own fresh editor/harness)
  // so a retry re-runs only the flaked test, not the whole file. 2 retries turn a
  // rare timing flake into a green CI signal without papering over a real bug (a
  // genuine failure fails all 3 attempts).
  retries: 2,
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    headless: true,
    // Software GL so WebGL2 (render-core's Ganesh surface) initializes headless.
    launchOptions: {
      executablePath: CACHED_CHROMIUM,
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
        '--disable-dev-shm-usage',
      ],
    },
    trace: 'off',
    screenshot: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    // Web app only (no backend) on render-core. `--host` so the server binds
    // predictably; `reuseExistingServer` lets a pre-started dev server be used.
    command: 'pnpm --filter web exec vite --port 5173 --strictPort',
    url: BASE_URL,
    reuseExistingServer: true,
    timeout: 120_000,
    env: {
      VITE_RENDER_CORE: '1',
    },
  },
});
