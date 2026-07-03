import { defineConfig, devices } from '@playwright/test';

/**
 * Headless Playwright gate for the render-core editor (Task 9e.2b).
 *
 * Runs the REAL editor against the forked Skia/Rust/WASM renderer
 * (`VITE_RENDER_CORE=1`) and asserts that committing gestures mutate the
 * live document — a permanent automated proof the fork is editor-ready
 * before the default flip.
 *
 * Browser: render-core needs a working WebGL2 context, so tests must run the
 * FULL Chromium build (not the headless shell, whose GL support is limited).
 * `channel: 'chromium'` is Playwright's supported way to force that — unlike
 * a hardcoded `executablePath` it survives Playwright version bumps (the old
 * pin to `chromium-1217` broke silently when 1.60 moved to `chromium-1223`).
 * Swiftshader flags below make GL work under headless.
 */

const PORT = 5173;
const BASE_URL = `http://localhost:${PORT}`;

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
    // Full Chromium (new headless), not the headless shell — see header comment.
    channel: 'chromium',
    // Software GL so WebGL2 (render-core's Ganesh surface) initializes headless.
    launchOptions: {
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
  // TWO ENVIRONMENTS (render-core audit, 2026-07-03). The default `chromium`
  // project is headless + SwiftShader (software GL): deterministic, runs
  // anywhere, and is the committed gate. `chromium-gpu` re-runs the SAME specs
  // headed on the REAL hardware GL stack (ANGLE Metal on macOS) — the pacing
  // diagnosis showed the two backends CAN behave identically-yet-differently
  // enough that a hardware pass is worth having on demand (perf-flavored axes,
  // driver-specific rendering quirks). It is OPT-IN via `E2E_GPU=1` so the
  // ordinary run doesn't double its wall time:
  //   pnpm --filter web test:e2e                    # swiftshader only (default)
  //   E2E_GPU=1 pnpm --filter web test:e2e          # both environments
  //   E2E_GPU=1 pnpm --filter web exec playwright test --project=chromium-gpu
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    ...(process.env.E2E_GPU
      ? [
          {
            name: 'chromium-gpu',
            use: {
              ...devices['Desktop Chrome'],
              headless: false,
              // Hardware GL: DROP the swiftshader launch args from the base
              // `use` — real ANGLE (Metal on macOS) initializes WebGL2 headed.
              launchOptions: { args: [] },
            },
          },
        ]
      : []),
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
