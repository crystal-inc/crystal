import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { browser } from '@wdio/globals';

import { viewportPoint } from '../../../harness/core/input/input.ts';
import { createHarness, type Harness } from '../../../harness/index.ts';

/**
 * Canvas performance rig. Explicit-only: it measures, it asserts nothing about
 * speed. Each step drives real input through the application and reads back
 * the in-page probe (`window.__crystalPerf`, E2E builds only) — frame gaps,
 * TS engine stage time, render-core time, input dispatch time.
 *
 *   CRYSTAL_PERF_SCENES=modern-100k,mixed-100k   scenes to run (default both)
 *   CRYSTAL_PERF_OUT=<file.json>                 where the report is written
 *   CRYSTAL_PERF_STEPS=pan,drag-all              measure only steps whose
 *                                                 label contains one of these
 *   CRYSTAL_PERF_SKIP=paste,duplicate            do not run these steps at all
 *   CRYSTAL_PERF_ACCESSIBILITY_MIRROR=1          keep the DOM mirror on
 *   CRYSTAL_PERF_REOPEN=1                        reload the app after the build
 *   CRYSTAL_PERF_CPU_PROFILE=<dir>               web only: CPU profile per step
 *   CRYSTAL_PERF_CPU_PROFILE_STEPS=drag-one,marq  the steps to profile
 *   CRYSTAL_PERF_FRESH_PROCESS=1                 reopen in a new web process
 *   CRYSTAL_PERF_KEEP_PIDS=1,2                   web processes alive before the run
 *   CRYSTAL_PERF_IDLE_MS=60000                   how long the idle step lasts
 *                                                 and measure the reopened file
 */

/**
 * CRYSTAL_PERF_FILE=<file.crystal> measures a user's file instead of a scene:
 * select everything, copy, paste — CRYSTAL_PERF_DOUBLINGS times (default 9),
 * each round doubling the page — and nothing else.
 */
const PERF_FILE = process.env.CRYSTAL_PERF_FILE ?? null;
const DOUBLINGS = Number(process.env.CRYSTAL_PERF_DOUBLINGS ?? 9);
const SCENES = (
  PERF_FILE
    ? 'file'
    : (process.env.CRYSTAL_PERF_SCENES ?? 'modern-100k,mixed-100k')
)
  .split(',')
  .map((scene) => scene.trim())
  .filter(Boolean);
const OUT = resolve(
  process.env.CRYSTAL_PERF_OUT ?? 'artifacts/perf/canvas-perf.json',
);
const ONLY = (process.env.CRYSTAL_PERF_STEPS ?? '')
  .split(',')
  .map((step) => step.trim())
  .filter(Boolean);
/** Steps whose label contains one of these are not run at all. */
const SKIP = (process.env.CRYSTAL_PERF_SKIP ?? '')
  .split(',')
  .map((step) => step.trim())
  .filter(Boolean);

/** Where the scene's first root sits on the canvas, clear of the side panels. */
/** Where the world origin sits on the canvas; `y` rises on a short canvas. */
const ORIGIN = { x: 420, y: 140 };
/**
 * A world point well inside the first board / a grid cell of every perf scene.
 * Not the first root's corner: with a selection, a press there lands on the
 * selection's resize handle and the step measures a resize instead of a drag.
 */
const FIRST_ROOT_POINT = { x: 650, y: 900 } as const;
const FRAME_MS = 16;
/** Wheel event spacing: a 120 Hz trackpad. */
const WHEEL_MS = 8;

interface CanvasRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ProbeWindow {
  __crystalPerf?: {
    loadScene(
      sceneId: string,
      part?: { fromBoard: number; toBoard: number },
    ): Promise<unknown>;
    sceneBoards(sceneId: string): number | null;
    loadCrystalFile(base64: string): Promise<unknown>;
    setAccessibilityMirror(enabled: boolean): void;
    setViewport(viewport: { x: number; y: number; scale: number }): void;
    state(): {
      nodes: number;
      roots: number;
      selected: number;
      viewport: { x: number; y: number; scale: number };
      firstRoot: { x: number; y: number } | null;
      origin: string;
      backend: string;
      domElements: number;
      rendererFailures: readonly string[];
      accessibilityMirror: boolean;
    };
    start(label: string): void;
    stop(): unknown;
  };
  __crystalPerfLoad?: { done: boolean; result?: unknown; error?: string };
}

async function canvasRect(): Promise<CanvasRect> {
  return browser.execute(() => {
    const canvas = Array.from(document.querySelectorAll('canvas')).find(
      (candidate) => {
        const bounds = candidate.getBoundingClientRect();
        return bounds.width > 200 && bounds.height > 200;
      },
    );
    if (!canvas) throw new Error('Perf rig could not find the canvas');
    const bounds = canvas.getBoundingClientRect();
    return {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    };
  });
}

async function loadScene(
  sceneId: string,
  part?: { fromBoard: number; toBoard: number },
): Promise<unknown> {
  if (sceneId === 'file')
    await browser.execute((base64: string) => {
      (window as unknown as { __crystalPerfFile: string }).__crystalPerfFile =
        base64;
    }, readFileSync(PERF_FILE!).toString('base64'));
  await browser.execute(
    (id: string, slice: { fromBoard: number; toBoard: number } | null) => {
      const page = window as unknown as ProbeWindow;
      const probe = page.__crystalPerf;
      if (!probe) throw new Error('Perf probe is not installed');
      page.__crystalPerfLoad = { done: false };
      (id === 'file'
        ? probe.loadCrystalFile(
            (window as unknown as { __crystalPerfFile: string })
              .__crystalPerfFile,
          )
        : probe.loadScene(id, slice ?? undefined)
      ).then(
        (result) => {
          page.__crystalPerfLoad = { done: true, result };
        },
        (error: unknown) => {
          page.__crystalPerfLoad = { done: true, error: String(error) };
        },
      );
    },
    sceneId,
    part ?? null,
  );
  for (;;) {
    await browser.pause(500);
    const load = await browser.execute(
      () => (window as unknown as ProbeWindow).__crystalPerfLoad,
    );
    // The marker lives on the page that started the build: without it the
    // web process was replaced mid-build and the build will never report.
    if (!load)
      throw new Error(
        'The page was replaced while the perf scene was building',
      );
    if (!load.done) continue;
    if (load.error) throw new Error(load.error);
    return load.result;
  }
}

/**
 * Reload the app and wait until the reopened file shows `nodes` nodes. The
 * page being replaced still answers for a moment; a mark on it tells the old
 * window from the reopened one.
 */
// Chromium only: a CPU profile of each named step, one file per step.
const CPU_PROFILE_DIR = process.env.CRYSTAL_PERF_CPU_PROFILE ?? null;
const CPU_PROFILE_STEPS = (process.env.CRYSTAL_PERF_CPU_PROFILE_STEPS ?? '')
  .split(',')
  .filter(Boolean);
const cdp = (method: string, params: Record<string, unknown> = {}) =>
  (
    browser as unknown as {
      sendCommandAndGetResult(
        method: string,
        params: Record<string, unknown>,
      ): Promise<unknown>;
    }
  ).sendCommandAndGetResult(method, params);

const FRESH_PROCESS = process.env.CRYSTAL_PERF_FRESH_PROCESS === '1';
const KEEP_PIDS = (process.env.CRYSTAL_PERF_KEEP_PIDS ?? '')
  .split(/[ ,]+/)
  .filter(Boolean);

/**
 * End the app's own web process so the page comes back in a new one, which is
 * what a user's next launch gets: a reload in place keeps the old page's
 * memory in the same process. Only a process that started after the run did
 * (not in CRYSTAL_PERF_KEEP_PIDS) and holds over 256 MiB is the scene's; any
 * other web process on the machine is left alone.
 */
function endSceneWebProcess(): void {
  const started = execSync('pgrep -f com.apple.WebKit.WebContent || true')
    .toString()
    .split('\n')
    .filter((pid) => /^\d+$/.test(pid) && !KEEP_PIDS.includes(pid));
  // The footprint, not the resident size: under memory pressure most of a
  // large page is compressed or swapped and its resident size says little.
  const unit = { K: 1 / 1024, M: 1, G: 1024 } as const;
  const scene = started
    .map((pid) => {
      const footprint = /(\d+)([KMG])\+?\s*$/.exec(
        execSync(`top -l 1 -pid ${pid} -stats mem || true`).toString().trim(),
      );
      const megabytes = footprint
        ? Number(footprint[1]) * unit[footprint[2] as keyof typeof unit]
        : 0;
      return { pid, megabytes };
    })
    .filter(({ megabytes }) => megabytes > 256)
    .sort((a, b) => b.megabytes - a.megabytes)[0];
  if (!scene) throw new Error('No web process holds the perf scene');
  process.kill(Number(scene.pid), 'SIGKILL');
}

async function reopen(nodes: number, mirror: boolean): Promise<number> {
  const startedAt = Date.now();
  if (FRESH_PROCESS) endSceneWebProcess();
  else
    await browser.execute(() => {
      (
        window as unknown as { __crystalPerfStale?: boolean }
      ).__crystalPerfStale = true;
      window.location.reload();
    });
  await browser.waitUntil(
    async () =>
      (await browser
        .execute((expected: number) => {
          const page = window as unknown as ProbeWindow & {
            __crystalPerfStale?: boolean;
          };
          return (
            page.__crystalPerfStale !== true &&
            page.__crystalPerf?.state().nodes === expected
          );
        }, nodes)
        // A page whose process just ended answers nothing until it is back.
        .catch(() => false)) === true,
    { timeout: 10 * 60_000, interval: 250 },
  );
  // The document is back before its canvas is; a renderer that gives up
  // says why instead of leaving a missing canvas to explain itself.
  await browser.waitUntil(
    async () => {
      const failures = await browser.execute(() => {
        const failed = (window as unknown as ProbeWindow).__crystalPerf!.state()
          .rendererFailures;
        const canvas = Array.from(document.querySelectorAll('canvas')).some(
          (candidate) => candidate.getBoundingClientRect().width > 200,
        );
        return canvas ? null : failed;
      });
      if (failures === null) return true;
      if (failures.length > 0)
        throw new Error(`The canvas renderer failed: ${failures.join(' | ')}`);
      return false;
    },
    { timeout: 3 * 60_000, interval: 500 },
  );
  const elapsed = Date.now() - startedAt;
  await browser.execute((enabled: boolean) => {
    (window as unknown as ProbeWindow).__crystalPerf!.setAccessibilityMirror(
      enabled,
    );
  }, mirror);
  return elapsed;
}

async function setViewport(x: number, y: number, scale: number): Promise<void> {
  await browser.execute(
    (viewport: { x: number; y: number; scale: number }) => {
      (window as unknown as ProbeWindow).__crystalPerf!.setViewport(viewport);
    },
    { x, y, scale },
  );
  // Let the tiles at the new camera settle so they are not billed to the
  // step that follows.
  await browser.pause(1500);
}

async function state() {
  return JSON.parse(
    await browser.execute(() =>
      JSON.stringify((window as unknown as ProbeWindow).__crystalPerf!.state()),
    ),
  ) as ReturnType<NonNullable<ProbeWindow['__crystalPerf']>['state']>;
}

describe('canvas performance rig', function () {
  // Building a 100k-node scene into a local file alone takes minutes.
  this.timeout(60 * 60_000);
  for (const sceneId of SCENES) {
    it(`measures ${sceneId}`, async function () {
      const harness: Harness = createHarness();
      // A step over a huge selection can hold the page for minutes; the probe
      // read that follows it must outwait that rather than fail the run.
      await browser.setTimeout({ script: 20 * 60_000 });
      await harness.app.prepareScenario('empty');

      // The harness observes through the accessibility mirror, which the
      // E2E baseline switches on and a user has off: one DOM element per
      // node. Measured with it off unless the run asks for it.
      const mirror = process.env.CRYSTAL_PERF_ACCESSIBILITY_MIRROR === '1';
      await browser.execute((enabled: boolean) => {
        (
          window as unknown as ProbeWindow
        ).__crystalPerf!.setAccessibilityMirror(enabled);
      }, mirror);

      const report: Record<string, unknown> = { sceneId };
      const loadStartedAt = Date.now();
      // CRYSTAL_PERF_BUILD_PARTS=n builds a modern scene in n sittings with
      // a reopen between them: WebKit kills a page over its memory limit, and
      // a 100k scene written in one sitting reaches it.
      const parts = Math.max(
        1,
        Number(process.env.CRYSTAL_PERF_BUILD_PARTS ?? 1),
      );
      const boards = await browser.execute(
        (id: string) =>
          (window as unknown as ProbeWindow).__crystalPerf!.sceneBoards(id),
        sceneId,
      );
      if (parts > 1 && boards !== null) {
        const reopens: number[] = [];
        for (let index = 0; index < parts; index++) {
          const fromBoard = Math.floor((boards * index) / parts);
          const toBoard = Math.floor((boards * (index + 1)) / parts);
          report.load = await loadScene(sceneId, { fromBoard, toBoard });
          if (index < parts - 1)
            reopens.push(
              await reopen((report.load as { nodes: number }).nodes, mirror),
            );
        }
        report.buildReopenMs = reopens;
      } else report.load = await loadScene(sceneId);
      report.loadWallMs = Date.now() - loadStartedAt;
      // CRYSTAL_PERF_REOPEN=1 reloads the app so the steps run on the file as
      // a user meets it — opened from disk — not on a scene the editor watched
      // being written (with that session's history and pending geometry).
      if (process.env.CRYSTAL_PERF_REOPEN === '1')
        report.reopenMs = await reopen(
          (report.load as { nodes: number }).nodes,
          mirror,
        );
      await browser.pause(3000);
      const canvas = await canvasRect();
      report.canvas = canvas;
      // A short canvas (a browser window) cannot show the first board's grab
      // point at the usual origin: lift the scene until the drags fit.
      ORIGIN.y = Math.min(140, canvas.height - FIRST_ROOT_POINT.y - 200);
      report.document = await state();
      report.accountEdition = process.env.CRYSTAL_E2E_ACCOUNT_EDITION ?? 'pro';

      const steps: unknown[] = [];
      report.steps = steps;
      const save = () => {
        mkdirSync(dirname(OUT), { recursive: true });
        const file = OUT.replace(/\.json$/, `.${sceneId}.json`);
        writeFileSync(file, JSON.stringify(report, null, 2));
      };

      // Held inside the canvas: the window, and so the canvas, follows the
      // display the run happens on, and a pointer past it is refused.
      const within = (value: number, start: number, extent: number) =>
        Math.round(Math.min(Math.max(value, start + 2), start + extent - 2));
      const at = (dx: number, dy: number) =>
        viewportPoint(
          within(canvas.x + ORIGIN.x + dx, canvas.x, canvas.width),
          within(canvas.y + ORIGIN.y + dy, canvas.y, canvas.height),
        );

      /** Run `drive` between the probe's start and stop; record the summary. */
      const measure = async (
        label: string,
        drive: () => Promise<void>,
        settleMs = 600,
      ): Promise<void> => {
        if (SKIP.some((skip) => label.includes(skip))) return;
        if (ONLY.length > 0 && !ONLY.some((only) => label.includes(only))) {
          await drive();
          await browser.pause(settleMs);
          return;
        }
        await browser.execute((name: string) => {
          (window as unknown as ProbeWindow).__crystalPerf!.start(name);
        }, label);
        const profiled =
          CPU_PROFILE_DIR !== null &&
          CPU_PROFILE_STEPS.some((step) => label.includes(step));
        if (profiled) {
          await cdp('Profiler.enable');
          await cdp('Profiler.setSamplingInterval', { interval: 200 });
          await cdp('Profiler.start');
        }
        const startedAt = Date.now();
        let failure: string | undefined;
        try {
          await drive();
        } catch (error) {
          failure = String(error);
        }
        if (profiled) {
          const { profile } = (await cdp('Profiler.stop')) as {
            profile: unknown;
          };
          mkdirSync(CPU_PROFILE_DIR!, { recursive: true });
          writeFileSync(
            resolve(
              CPU_PROFILE_DIR!,
              `${sceneId}.${label.replace(/[^a-z0-9.-]+/gi, '-')}.cpuprofile`,
            ),
            JSON.stringify(profile),
          );
        }
        await browser.pause(settleMs);
        // As JSON text: WebDriver refuses a result holding a non-finite
        // number, and a summary of a stalled step can hold one.
        const summary: unknown = JSON.parse(
          await browser.execute(() =>
            JSON.stringify(
              (window as unknown as ProbeWindow).__crystalPerf!.stop(),
            ),
          ),
        );
        steps.push({
          label,
          wallMs: Date.now() - startedAt,
          state: await state(),
          failure,
          summary,
        });
        save();
      };

      /** Press at the first root and move `frames` steps, one per frame. */
      const dragFirstRoot = async (
        scale: number,
        frames: number,
        holding?: 'Alt',
      ): Promise<void> => {
        const composer = harness.input.sequence();
        const grabX = FIRST_ROOT_POINT.x * scale;
        const grabY = FIRST_ROOT_POINT.y * scale;
        composer.movePointerToViewport(at(grabX, grabY)).pause(100);
        if (holding) composer.keyDown(holding);
        composer.pointerDown();
        for (let frame = 1; frame <= frames; frame++) {
          composer
            .movePointerToViewport(at(grabX + frame * 2, grabY + frame))
            .pause(FRAME_MS);
        }
        composer.pointerUp();
        if (holding) composer.keyUp(holding);
        await composer.perform();
      };

      // A trackpad stream: one wheel event every WHEEL_MS, the modifier held
      // across the whole gesture rather than pressed around each event.
      const wheel = async (
        events: number,
        delta: { deltaX?: number; deltaY?: number },
        holding?: 'Meta',
      ): Promise<void> => {
        const composer = harness.input.sequence();
        composer.movePointerToViewport(at(300, 250));
        if (holding) composer.keyDown(holding);
        for (let event = 0; event < events; event++)
          composer.wheel({ ...delta, durationMs: WHEEL_MS });
        if (holding) composer.keyUp(holding);
        await composer.perform();
      };

      if (PERF_FILE) {
        // ── a user's file: select all, copy, paste, doubling every round ──
        await setViewport(ORIGIN.x, ORIGIN.y, 0.05);
        const sceneMemory = (): number => {
          const unit = { K: 1 / 1024, M: 1, G: 1024 } as const;
          let largest = 0;
          for (const pid of execSync('pgrep -f com.apple.WebKit.WebContent || true')
            .toString()
            .split('\n')
            .filter((line) => /^\d+$/.test(line) && !KEEP_PIDS.includes(line))) {
            const footprint = /(\d+)([KMG])\+?\s*$/.exec(
              execSync(`top -l 1 -pid ${pid} -stats mem || true`)
                .toString()
                .trim(),
            );
            if (footprint)
              largest = Math.max(
                largest,
                Number(footprint[1]) *
                  unit[footprint[2] as keyof typeof unit],
              );
          }
          return Math.round(largest);
        };
        const rounds: unknown[] = [];
        report.rounds = rounds;
        for (let round = 0; round < DOUBLINGS; round++) {
          const before = (await state()).nodes;
          const startedAt = Date.now();
          let landedMs = -1;
          await measure(
            `double-${round}`,
            async () => {
              await harness.input.keyboard.press('Meta+a');
              await harness.input.keyboard.press('Meta+c');
              await harness.input.keyboard.press('Meta+v');
              for (;;) {
                await browser.pause(100);
                if ((await state()).nodes >= before * 2) break;
              }
              landedMs = Date.now() - startedAt;
            },
            1500,
          );
          rounds.push({
            round,
            before,
            after: (await state()).nodes,
            landedMs,
            wallMs: Date.now() - startedAt,
            memoryMb: sceneMemory(),
          });
          save();
          // Keep the doubled copies, but drop their selection before the next.
          await harness.input.keyboard.press('Escape');
        }
        save();
        return;
      }

      // ── camera ────────────────────────────────────────────────────────────
      await setViewport(ORIGIN.x, ORIGIN.y, 1);
      await measure('idle', () =>
        browser.pause(Number(process.env.CRYSTAL_PERF_IDLE_MS ?? 1000)),
      );
      // Three seconds of continuous trackpad scrolling / zooming each.
      await measure('pan@1', () => wheel(360, { deltaX: 10, deltaY: 14 }));
      await setViewport(ORIGIN.x, ORIGIN.y, 0.1);
      await measure('pan@0.1', () => wheel(360, { deltaX: 10, deltaY: 14 }));
      await setViewport(ORIGIN.x, ORIGIN.y, 0.02);
      await measure('pan@0.02', () => wheel(360, { deltaX: 4, deltaY: 14 }));
      await setViewport(ORIGIN.x, ORIGIN.y, 1);
      await measure('zoom-out', () => wheel(270, { deltaY: 4 }, 'Meta'));
      await measure('zoom-in', () => wheel(270, { deltaY: -4 }, 'Meta'));

      // ── pointing ──────────────────────────────────────────────────────────
      await setViewport(ORIGIN.x, ORIGIN.y, 1);
      await measure('hover@1', async () => {
        const composer = harness.input.sequence();
        for (let frame = 0; frame < 120; frame++) {
          composer
            .movePointerToViewport(at(frame * 4, 20 + frame * 2))
            .pause(FRAME_MS);
        }
        await composer.perform();
      });
      // The first click and the first drag of a session, then the same drag
      // again: what a first interaction costs over a repeated one.
      await measure('click-one@1', async () => {
        const composer = harness.input.sequence();
        composer
          .movePointerToViewport(at(FIRST_ROOT_POINT.x, FIRST_ROOT_POINT.y))
          .pause(100)
          .pointerDown()
          .pause(60)
          .pointerUp();
        await composer.perform();
      });
      await measure('drag-one@1', () => dragFirstRoot(1, 120));
      await harness.input.keyboard.press('Meta+z');
      await measure('drag-one-again@1', () => dragFirstRoot(1, 120));
      await harness.input.keyboard.press('Meta+z');
      await harness.input.keyboard.press('Escape');

      // ── many: marquee from the empty band left of the scene ───────────────
      await setViewport(ORIGIN.x, ORIGIN.y, 0.02);
      await measure('marquee-many@0.02', async () => {
        const composer = harness.input.sequence();
        composer.movePointerToViewport(at(-30, -30)).pause(100).pointerDown();
        for (let frame = 1; frame <= 100; frame++) {
          composer
            .movePointerToViewport(at(-30 + frame * 3.4, -30 + frame * 4.3))
            .pause(FRAME_MS);
        }
        composer.pointerUp();
        await composer.perform();
      });
      await measure('drag-many@0.02', () => dragFirstRoot(0.02, 120));
      await measure('alt-drag-many@0.02', () => dragFirstRoot(0.02, 90, 'Alt'));
      await measure(
        'copy-many',
        () => harness.input.keyboard.press('Meta+c'),
        1500,
      );
      await measure(
        'paste-many',
        () => harness.input.keyboard.press('Meta+v'),
        2500,
      );
      await measure(
        'delete-many',
        () => harness.input.keyboard.press('Backspace'),
        2500,
      );
      await measure(
        'undo-delete-many',
        () => harness.input.keyboard.press('Meta+z'),
        2500,
      );
      await harness.input.keyboard.press('Escape');

      // ── everything ────────────────────────────────────────────────────────
      await measure(
        'select-all',
        () => harness.input.keyboard.press('Meta+a'),
        3000,
      );
      await measure('drag-all@0.02', () => dragFirstRoot(0.02, 120), 3000);
      await measure(
        'undo-drag-all',
        () => harness.input.keyboard.press('Meta+z'),
        3000,
      );
      await setViewport(ORIGIN.x, ORIGIN.y, 1);
      await measure('drag-all@1', () => dragFirstRoot(1, 120), 3000);
      await measure(
        'undo-drag-all@1',
        () => harness.input.keyboard.press('Meta+z'),
        3000,
      );
      await measure(
        'duplicate-all',
        () => harness.input.keyboard.press('Meta+d'),
        8000,
      );
      save();
    });
  }
});
