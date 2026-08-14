import { defineConfig, devices } from '@playwright/test';
import { createServer } from 'node:net';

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

const HOST = '127.0.0.1';

async function findAvailablePort() {
  return await new Promise<number>((resolve, reject) => {
    const server = createServer();

    server.unref();
    server.once('error', reject);
    server.listen(0, HOST, () => {
      const address = server.address();

      if (address === null || typeof address === 'string') {
        server.close();
        reject(new Error('Failed to allocate a Playwright web-server port'));
        return;
      }

      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(address.port);
      });
    });
  });
}

const inheritedPort = process.env.PLAYWRIGHT_WEB_SERVER_PORT;
const port = inheritedPort
  ? Number.parseInt(inheritedPort, 10)
  : await findAvailablePort();
if (!inheritedPort) process.env.PLAYWRIGHT_WEB_SERVER_PORT = String(port);
const baseUrl = `http://${HOST}:${port}`;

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
    baseURL: baseUrl,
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
  // TWO ENVIRONMENTS (render-core audit, 2026-07-03). The EVERYDAY default is
  // the single `chromium` project: headless + SwiftShader (software GL) —
  // deterministic, no windows, laptop stays usable. `chromium-gpu` re-runs the
  // SAME specs headed on the REAL hardware GL stack (ANGLE Metal on macOS;
  // ~4× faster on the SSIM corpus, and it catches backend-specific behavior) —
  // opt IN after landing meaningful changes:
  //   pnpm --filter web test:e2e                                    # everyday (software only)
  //   E2E_GPU=1 pnpm --filter web test:e2e                          # BOTH (before merge / after changes)
  //   E2E_GPU=1 pnpm --filter web exec playwright test --project=chromium-gpu  # hardware only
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
    // Every run owns a fresh Vite server on an OS-assigned port. This keeps
    // parallel worktrees isolated and prevents attaching to an unrelated app.
    command: `pnpm --filter web exec vite --mode e2e --host ${HOST} --port ${port} --strictPort`,
    url: baseUrl,
    timeout: 120_000,
    env: {
      VITE_RENDER_CORE: '1',
    },
  },
});
