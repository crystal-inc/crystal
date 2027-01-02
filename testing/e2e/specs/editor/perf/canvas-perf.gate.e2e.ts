import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { browser } from '@wdio/globals';

import { NATIVE_E2E_APP_EXECUTABLE_PATH } from '../../../config/nativeE2EArtifact.ts';
import { viewportPoint } from '../../../harness/core/input/input.ts';
import { createHarness, type Harness } from '../../../harness/index.ts';
import { seededRandom } from '../../../scripts/canvasPerfStatistics.mjs';

/**
 * Canvas performance rig. Explicit-only: it measures, it asserts nothing about
 * speed. Each step drives real input through the application and reads back
 * the in-page probe (`window.__crystalPerf`, E2E builds only): frame gaps,
 * TS engine stage time, render-core time, input dispatch time.
 *
 *   CRYSTAL_PERF_SCENES=modern-100k,mixed-100k   scenes to run (default both)
 *   CRYSTAL_PERF_BOARDS=400                      build the first 400 boards of the named fixture
 *   CRYSTAL_PERF_AGENT_EDIT=1                  run gestures during a hosted scripted edit
 *   CRYSTAL_PERF_STAGED_EDIT=1                 continuously edit twenty visible existing nodes during gestures
 *   CRYSTAL_PERF_STAGED_INSERT=1               continuously create visible nodes during pan, zoom and drag
 *   CRYSTAL_PERF_AGENT_LOADING=1               compare gestures with three working frames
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
 * select everything, copy, paste (CRYSTAL_PERF_DOUBLINGS times (default 9),
 * each round doubling the page) and nothing else.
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

/**
 * A world point well inside the first board / a grid cell of every perf scene.
 * Not the first root's corner: with a selection, a press there lands on the
 * selection's resize handle and the step measures a resize instead of a drag.
 */
const FIRST_ROOT_POINT = { x: 650, y: 900 } as const;
const FRAME_MS = 16;
/** Requested tick spacing. The AppKit driver can deliver events further apart. */
const WHEEL_MS = 8;

interface CanvasRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface StagedOptions {
  input: 'wheel' | 'pointerdown';
  operation: 'insert' | 'edit';
  presentation: 'agent' | 'plain';
  periodMs: number;
  writes: number;
}

interface StagedResult {
  presentation: 'agent' | 'plain';
  commits: number;
  inputs: number;
  writes: {
    index: number;
    scheduledAt: number;
    backlog: number;
    latenessMs?: number;
  }[];
  legStarts: number[];
  functionTimings?: Record<string, unknown>;
  pixels: { x: number; y: number; rgb: number[] }[];
  yellow: boolean;
}

type ProtocolGesture = 'pan' | 'zoom' | 'drag';

interface ProtocolBlock {
  index: number;
  process: number;
  loadGate: { passed: boolean; waitedMs: number; loadAvg1: number };
  environment: Record<string, string>;
  environmentAfter?: Record<string, string>;
  turns: {
    label: string;
    arm: 'agent' | 'plain';
    periodMs: number;
    gesture: ProtocolGesture;
    position: number;
    aaSlot?: number;
  }[];
}

/**
 * ABBA measurement protocol (staged runs). Blocks alternate the `plain` arm (A)
 * and the `agent` arm (B) in ABBA or BAAB order drawn from the seed.
 *   CRYSTAL_PERF_WRITE_PERIODS_MS=750,250,100  open-loop write period T
 *   CRYSTAL_PERF_WRITES=16                     writes per turn
 *   CRYSTAL_PERF_BLOCKS=5                      ABBA blocks (≥10 turns per arm)
 *   CRYSTAL_PERF_SEED=1                        block order and bootstrap seed
 *   CRYSTAL_PERF_GESTURES=pan                  pan, zoom, drag
 *   CRYSTAL_PERF_MAX_LOAD=4                    1-minute load average a block waits for
 *   CRYSTAL_PERF_LOAD_WAIT_MS=600000           then it runs and is marked rejected
 */
const list = (value: string | undefined, fallback: string) =>
  (value ?? fallback)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
const PROTOCOL = {
  periodsMs: list(process.env.CRYSTAL_PERF_WRITE_PERIODS_MS, '750').map(Number),
  writes: Number(process.env.CRYSTAL_PERF_WRITES ?? 16),
  blocks: Number(process.env.CRYSTAL_PERF_BLOCKS ?? 5),
  seed: Number(process.env.CRYSTAL_PERF_SEED ?? 1),
  gestures: list(process.env.CRYSTAL_PERF_GESTURES, 'pan') as ProtocolGesture[],
  maxLoad: Number(process.env.CRYSTAL_PERF_MAX_LOAD ?? 4),
  loadWaitMs: Number(process.env.CRYSTAL_PERF_LOAD_WAIT_MS ?? 600_000),
};
const PROTOCOL_TICK_MS = 16;
const PROTOCOL_LEG_TICKS = 30;
const ABBA = ['plain', 'agent', 'agent', 'plain'] as const;
const BAAB = ['agent', 'plain', 'plain', 'agent'] as const;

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
      singleSelectedId: string | null;
      viewport: { x: number; y: number; scale: number };
      firstRoot: { x: number; y: number } | null;
      origin: string;
      backend: string;
      domElements: number;
      rendererFailures: readonly string[];
      accessibilityMirror: boolean;
    };
    armAgentEdit(input: 'wheel' | 'pointerdown'): Promise<void>;
    finishAgentEdit(): {
      applied: number;
      targets: number;
      inputBefore: number;
      inputAfter: number;
    };
    armStagedMutation(options: StagedOptions): Promise<void>;
    endStagedInput(): Promise<StagedResult>;
    finishStagedMutation(): Promise<void>;
    resizeState(ids?: string[]): {
      boxes: (CanvasRect & { id: string })[];
      selected: string[];
      undoDepth: number;
      undoLabel: string | null;
    };
    beginAgentLoading(targets: string[]): void;
    workingAgentFrames(): string[];
    endAgentLoading(): boolean;
    start(label: string): Promise<void>;
    stop(): Promise<unknown>;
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
/** WebKit content processes on this machine and their footprint in MiB. */
function webContentFootprints(): Map<string, number> {
  // The footprint, not the resident size: under memory pressure most of a
  // large page is compressed or swapped and its resident size says little.
  const unit = { K: 1 / 1024, M: 1, G: 1024 } as const;
  const pids = execSync('pgrep -f com.apple.WebKit.WebContent || true')
    .toString()
    .split('\n')
    .filter((pid) => /^\d+$/.test(pid) && !KEEP_PIDS.includes(pid));
  return new Map(
    pids.map((pid) => {
      const footprint = /(\d+)([KMG])\+?\s*$/.exec(
        execSync(`top -l 1 -pid ${pid} -stats mem || true`).toString().trim(),
      );
      return [
        pid,
        footprint
          ? Number(footprint[1]) * unit[footprint[2] as keyof typeof unit]
          : 0,
      ];
    }),
  );
}

/**
 * The scene's own web process. Other Crystal apps may run on this machine, so
 * it is the process that grew most while the scene loaded, and after a reopen
 * the largest process that did not exist before it.
 */
let sceneWebProcess: string | null = null;
let webProcessesBeforeLoad: Map<string, number> | null = null;
function trackSceneWebProcess(before: Map<string, number>): void {
  const growth = [...webContentFootprints()]
    .map(([pid, megabytes]) => ({
      pid,
      grown: megabytes - (before.get(pid) ?? 0),
    }))
    .sort((a, b) => b.grown - a.grown)[0];
  if (!growth || growth.grown < 64)
    throw new Error('No web process grew while the scene loaded');
  sceneWebProcess = growth.pid;
}

/**
 * End the app's own web process so the page comes back in a new one, which is
 * what a user's next launch gets: a reload in place keeps the old page's
 * memory in the same process. Without a tracked process, only one that started
 * after the run (not in CRYSTAL_PERF_KEEP_PIDS) and holds over 256 MiB counts.
 */
function endSceneWebProcess(): Map<string, number> {
  const current = webContentFootprints();
  const scene =
    sceneWebProcess ??
    [...current]
      .filter(([, megabytes]) => megabytes > 256)
      .sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!scene || !current.has(scene))
    throw new Error('No web process holds the perf scene');
  process.kill(Number(scene), 'SIGKILL');
  return current;
}

async function reopen(nodes: number, mirror: boolean): Promise<number> {
  const startedAt = Date.now();
  const killed = FRESH_PROCESS ? endSceneWebProcess() : null;
  if (!killed)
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
  if (killed)
    sceneWebProcess =
      [...webContentFootprints()]
        .filter(([pid]) => !killed.has(pid))
        .sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const elapsed = Date.now() - startedAt;
  await browser.execute((enabled: boolean) => {
    (window as unknown as ProbeWindow).__crystalPerf!.setAccessibilityMirror(
      enabled,
    );
  }, mirror);
  return elapsed;
}

const shell = (command: string) => {
  try {
    return execSync(command, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'unavailable';
  }
};

/** Thermal, power and load state; the report keeps it beside each block. */
function captureEnvironment(): Record<string, string> {
  return {
    at: new Date().toISOString(),
    loadavg: shell('sysctl -n vm.loadavg'),
    therm: shell('pmset -g therm'),
    power: shell('pmset -g batt').split('\n')[0] ?? 'unavailable',
  };
}

const loadAverage = () =>
  Number(/[\d.]+/.exec(shell('sysctl -n vm.loadavg'))?.[0] ?? NaN);

/** A block starts only below the load threshold; past the wait it runs, marked failed. */
async function waitForLoad(): Promise<ProtocolBlock['loadGate']> {
  const startedAt = Date.now();
  for (;;) {
    const loadAvg1 = loadAverage();
    const waitedMs = Date.now() - startedAt;
    if (loadAvg1 < PROTOCOL.maxLoad)
      return { passed: true, waitedMs, loadAvg1 };
    if (waitedMs >= PROTOCOL.loadWaitMs)
      return { passed: false, waitedMs, loadAvg1 };
    await browser.pause(5000);
  }
}

/** Which binary and source produced the numbers. */
async function appIdentity() {
  const protocol = await browser.execute(() => location.protocol);
  const executable = existsSync(NATIVE_E2E_APP_EXECUTABLE_PATH)
    ? createHash('sha256')
        .update(readFileSync(NATIVE_E2E_APP_EXECUTABLE_PATH))
        .digest('hex')
    : null;
  return {
    protocol,
    executable: NATIVE_E2E_APP_EXECUTABLE_PATH,
    // Tauri embeds the frontend assets in this executable, so one digest covers both.
    executableSha256: executable,
    gitHead: shell('git rev-parse HEAD'),
    worktreeDiffSha256: createHash('sha256')
      .update(shell('git diff HEAD'))
      .digest('hex'),
  };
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
    // The board center lies in the gutter. Anchor inside the first photo-backed card.
    const agentEditing = process.env.CRYSTAL_PERF_AGENT_EDIT === '1';
    // The scripted agent inserts its card over the first chart. Both drag arms
    // must grab the same authored content, outside that insertion.
    const grab = /^(effects|modern)-/.test(sceneId)
      ? { x: agentEditing ? 760 : 120, y: 220 }
      : FIRST_ROOT_POINT;
    it(`measures ${sceneId}`, async function () {
      const harness: Harness = createHarness();
      // A step over a huge selection can hold the page for minutes; the probe
      // read that follows it must outwait that rather than fail the run.
      await browser.setTimeout({ script: 20 * 60_000 });
      await harness.app.prepareScenario('empty');

      // The harness observes through the accessibility mirror, which the
      // E2E baseline switches on and a user has off: one DOM element per
      // node. Keep the application default for representative measurements.
      const mirror = process.env.CRYSTAL_PERF_ACCESSIBILITY_MIRROR === '1';
      await browser.execute((enabled: boolean) => {
        (
          window as unknown as ProbeWindow
        ).__crystalPerf!.setAccessibilityMirror(enabled);
      }, mirror);

      const report: Record<string, unknown> = { sceneId };
      const steps: unknown[] = [];
      report.steps = steps;
      const save = () => {
        mkdirSync(dirname(OUT), { recursive: true });
        const file = OUT.replace(/\.json$/, `.${sceneId}.json`);
        writeFileSync(file, JSON.stringify(report, null, 2));
      };

      save();
      if (FRESH_PROCESS) webProcessesBeforeLoad = webContentFootprints();
      const loadStartedAt = Date.now();
      // CRYSTAL_PERF_BUILD_PARTS=n builds a modern scene in n sittings with
      // a reopen between them: WebKit kills a page over its memory limit, and
      // a 100k scene written in one sitting reaches it.
      const parts = Math.max(
        1,
        Number(process.env.CRYSTAL_PERF_BUILD_PARTS ?? 1),
      );
      const sceneBoards = await browser.execute(
        (id: string) =>
          (window as unknown as ProbeWindow).__crystalPerf!.sceneBoards(id),
        sceneId,
      );
      const requestedBoards = Number(
        process.env.CRYSTAL_PERF_BOARDS ?? sceneBoards,
      );
      if (
        sceneBoards !== null &&
        (!Number.isInteger(requestedBoards) ||
          requestedBoards < 1 ||
          requestedBoards > sceneBoards)
      )
        throw new Error(
          `Requested ${requestedBoards} boards from a ${sceneBoards}-board fixture`,
        );
      if (
        sceneBoards !== null &&
        (parts > 1 || requestedBoards < sceneBoards)
      ) {
        const segments: {
          fromBoard: number;
          toBoard: number;
          load?: unknown;
          reopenedMs?: number;
        }[] = [];
        report.build = { requestedBoards, sceneBoards, segments };
        for (let index = 0; index < parts; index++) {
          const fromBoard = Math.floor((requestedBoards * index) / parts);
          const toBoard = Math.floor((requestedBoards * (index + 1)) / parts);
          if (fromBoard === toBoard) continue;
          const segment: (typeof segments)[number] = { fromBoard, toBoard };
          segments.push(segment);
          save();
          report.load = segment.load = await loadScene(sceneId, {
            fromBoard,
            toBoard,
          });
          save();
          if (index < parts - 1)
            segment.reopenedMs = await reopen(
              (report.load as { nodes: number }).nodes,
              mirror,
            );
          save();
        }
      } else report.load = await loadScene(sceneId);
      report.loadWallMs = Date.now() - loadStartedAt;
      if (webProcessesBeforeLoad && !sceneWebProcess)
        trackSceneWebProcess(webProcessesBeforeLoad);
      save();
      // CRYSTAL_PERF_REOPEN=1 reloads the app so the steps run on the file as
      // a user meets it, opened from disk, not on a scene the editor watched
      // being written (with that session's history and pending geometry).
      if (process.env.CRYSTAL_PERF_REOPEN === '1')
        report.reopenMs = await reopen(
          (report.load as { nodes: number }).nodes,
          mirror,
        );
      await browser.pause(3000);
      const canvas = await canvasRect();
      report.canvas = canvas;
      // Keep the authored grab point in the working area at every scale.
      const center = { x: canvas.width / 2, y: canvas.height / 2 };
      let origin = center;
      const frameFirstBoard = (scale: number) => {
        origin = { x: center.x - grab.x * scale, y: center.y - grab.y * scale };
        return setViewport(origin.x, origin.y, scale);
      };
      report.document = await state();
      report.accountEdition = process.env.CRYSTAL_E2E_ACCOUNT_EDITION ?? 'pro';

      // Held inside the canvas: the window, and so the canvas, follows the
      // display the run happens on, and a pointer past it is refused.
      const within = (value: number, start: number, extent: number) =>
        Math.round(Math.min(Math.max(value, start + 2), start + extent - 2));
      const at = (dx: number, dy: number) =>
        viewportPoint(
          within(canvas.x + origin.x + dx, canvas.x, canvas.width),
          within(canvas.y + origin.y + dy, canvas.y, canvas.height),
        );

      /** Run `drive` between the probe's start and stop; record the summary. */
      const measure = async (
        label: string,
        drive: () => Promise<void>,
        settleMs = 600,
      ): Promise<boolean> => {
        if (SKIP.some((skip) => label.includes(skip))) return false;
        if (ONLY.length > 0 && !ONLY.some((only) => label.includes(only))) {
          await drive();
          await browser.pause(settleMs);
          return true;
        }
        const startedAt = Date.now();
        const step: {
          label: string;
          wallMs?: number;
          summary?: unknown;
          state?: Awaited<ReturnType<typeof state>>;
          failure?: string;
        } = { label };
        steps.push(step);
        save();
        try {
          await browser.execute(
            (name: string) =>
              (window as unknown as ProbeWindow).__crystalPerf!.start(name),
            label,
          );
          const profiled =
            CPU_PROFILE_DIR !== null &&
            CPU_PROFILE_STEPS.some((step) => label.includes(step));
          if (profiled) {
            await cdp('Profiler.enable');
            await cdp('Profiler.setSamplingInterval', { interval: 200 });
            await cdp('Profiler.start');
          }
          try {
            await drive();
          } catch (error) {
            step.failure = String(error);
            save();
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
            await browser.execute(async () =>
              JSON.stringify(
                await (window as unknown as ProbeWindow).__crystalPerf!.stop(),
              ),
            ),
          );
          step.summary = summary;
          step.state = await state();
          if (step.failure) throw new Error(step.failure);
          if (label.includes('-staged-')) {
            const stages = (
              summary as { work: { stages: Record<string, { count: number }> } }
            ).work.stages;
            const activity = label.includes('-staged-edit-')
              ? 'agent.animation.capture-old-geometry'
              : 'agent.scene-reveal.publish';
            const result = (
              report.agentMutations as Record<string, StagedResult>
            )[label];
            const commits = result?.commits;
            if (
              !commits ||
              stages['workspace.canonical.apply']?.count !== commits
            )
              throw new Error(
                `Canonical document writes during ${label}: expected ${commits}, recorded ${stages['workspace.canonical.apply']?.count}`,
              );
            // The arm switch is only meaningful if the plain arm really skips agent presentation.
            const presented =
              activity in stages &&
              'agent.animation.effect-prepared.edit' in stages;
            if (
              result.presentation === 'agent'
                ? !presented
                : 'agent.animation.effect-prepared.edit' in stages
            )
              throw new Error(
                `${result.presentation === 'agent' ? 'Missing' : 'Unexpected'} agent presentation during ${label}`,
              );
          }
          const drag = (
            summary as { drag?: { moved: number; created: number } }
          ).drag;
          if (drag) {
            const minimum =
              label.includes('-many') || label.includes('-all') ? 2 : 1;
            const changed = label.startsWith('alt-drag')
              ? drag.created
              : drag.moved;
            const stages = (
              summary as { work: { stages: Record<string, unknown> } }
            ).work.stages;
            if (!('drag.sample' in stages))
              throw new Error(
                `The press during ${label} did not drive the node drag gesture`,
              );
            if (changed < minimum)
              throw new Error(
                `Expected at least ${minimum} selected nodes to ${label.startsWith('alt-drag') ? 'duplicate' : 'move'} during ${label}, observed ${changed}`,
              );
          }
        } catch (error) {
          step.failure ??= String(error);
          throw new Error(step.failure, { cause: error });
        } finally {
          step.wallMs = Date.now() - startedAt;
          save();
        }
        return true;
      };

      /** Press at the first root and move `frames` steps, one per frame. */
      const dragFirstRoot = async (
        scale: number,
        frames: number,
        holding?: 'Alt',
        start = at(grab.x * scale, grab.y * scale),
      ): Promise<void> => {
        const composer = harness.input.sequence();
        composer.movePointerToViewport(start).pause(100);
        if (holding) composer.keyDown(holding);
        composer.pointerDown();
        for (let frame = 1; frame <= frames; frame++) {
          composer
            .movePointerToViewport(
              viewportPoint(
                within(start.x + frame * 2, canvas.x, canvas.width),
                within(start.y + frame, canvas.y, canvas.height),
              ),
            )
            .pause(FRAME_MS);
        }
        composer.pointerUp();
        if (holding) composer.keyUp(holding);
        await composer.perform();
      };

      // A trackpad stream requesting WHEEL_MS per tick, with the modifier held
      // across the whole gesture rather than pressed around each event.
      const wheel = async (
        events: number,
        delta: { deltaX?: number; deltaY?: number },
        holding?: 'Meta',
        legs = 1,
        tickMs = WHEEL_MS,
      ): Promise<void> => {
        const composer = harness.input.sequence();
        const before = (await state()).viewport;
        composer.movePointerToViewport(
          viewportPoint(
            Math.round(canvas.x + canvas.width / 2),
            Math.round(canvas.y + canvas.height / 2),
          ),
        );
        if (holding) composer.keyDown(holding);
        for (let leg = 0; leg < legs; leg++) {
          const direction = leg % 2 === 0 ? 1 : -1;
          for (let event = 0; event < events; event++)
            composer.wheel({
              deltaX: (delta.deltaX ?? 0) * direction,
              deltaY: (delta.deltaY ?? 0) * direction,
              durationMs: tickMs,
            });
        }
        if (holding) composer.keyUp(holding);
        await composer.perform();
        const after = (await state()).viewport;
        if (
          holding
            ? before.scale === after.scale
            : before.x === after.x && before.y === after.y
        )
          throw new Error(
            `Wheel input did not ${holding ? 'zoom' : 'pan'} the canvas`,
          );
      };

      /** One held drag that reverses every `ticks` moves, at a constant tick. */
      const zigzagDrag = async (
        start: { x: number; y: number },
        legs: number,
        ticks: number,
      ) => {
        const composer = harness.input.sequence();
        composer
          .movePointerToViewport(viewportPoint(start.x, start.y))
          .pause(100)
          .pointerDown();
        for (let leg = 0; leg < legs; leg++)
          for (let tick = 1; tick <= ticks; tick++) {
            const offset = leg % 2 === 0 ? tick : ticks - tick;
            composer
              .movePointerToViewport(
                viewportPoint(
                  within(start.x + offset * 2, canvas.x, canvas.width),
                  within(start.y + offset, canvas.y, canvas.height),
                ),
              )
              .pause(PROTOCOL_TICK_MS);
          }
        composer.pointerUp();
        await composer.perform();
      };

      if (
        process.env.CRYSTAL_PERF_STAGED_INSERT === '1' ||
        process.env.CRYSTAL_PERF_STAGED_EDIT === '1'
      ) {
        const operation =
          process.env.CRYSTAL_PERF_STAGED_EDIT === '1' ? 'edit' : 'insert';
        const scale = Math.min(canvas.width / 4700, canvas.height / 2200);
        const position = () => {
          origin = { x: center.x - 2130 * scale, y: center.y - 900 * scale };
          return setViewport(origin.x, origin.y, scale);
        };
        const verifyPixels = process.env.CRYSTAL_PERF_VERIFY_METAL === '1';
        const checkStagedPixels = async (
          beforeEdit: boolean,
          end?: StagedResult,
        ) => {
          const points: { x: number; y: number; expected: number[] }[] = [];
          const pixel = (x: number, y: number, settled: number[]) => {
            points.push({
              x: origin.x + x * scale,
              y: origin.y + y * scale,
              expected: beforeEdit
                ? [255, 128, 0]
                : end?.yellow
                  ? [255, 255, 0]
                  : settled,
            });
          };
          for (let group = 0; group < 4; group++) {
            const x = (group % 3) * 1480 + 120 + (group === 3 ? 320 : 0);
            pixel(x + 220, 760, [255, 0, 255]);
            for (let child = 0; child < 4; child++)
              pixel(
                x + 60 + 100 * (child % 2),
                612 + 85 * Math.floor(child / 2),
                [0, 255, 255],
              );
          }
          for (const point of end?.pixels ?? [])
            pixel(point.x, point.y, point.rgb);
          // Wait for real Metal pixels outside the timing window. A reveal can
          // legitimately keep some newly inserted content hidden for up to 20 s.
          let mismatch = '';
          await browser
            .waitUntil(
              async () => {
                mismatch = await browser.execute(
                  async (samples: typeof points) => {
                    const host = window as unknown as {
                      __TAURI__: {
                        core: {
                          invoke(
                            command: string,
                            args: object,
                          ): Promise<ArrayBuffer | number[]>;
                        };
                      };
                    };
                    const pixels = samples.map(({ x, y, expected }) => ({
                      x: Math.floor(x * devicePixelRatio),
                      y: Math.floor(y * devicePixelRatio),
                      expected,
                    }));
                    // Read a row at a time. Every point on that row comes from one Metal surface sample.
                    for (const y of new Set(pixels.map((point) => point.y))) {
                      const row = pixels.filter((point) => point.y === y);
                      const x = Math.min(...row.map((point) => point.x));
                      const w =
                        Math.max(...row.map((point) => point.x)) - x + 1;
                      const raw = await host.__TAURI__.core.invoke(
                        'sample_pixels',
                        { x, y, w, h: 1 },
                      );
                      const bytes = new Uint8Array(raw);
                      if (bytes.length !== w * 4)
                        return 'Incomplete Metal pixel row at ' + y;
                      for (const point of row) {
                        const offset = (point.x - x) * 4;
                        if (
                          point.expected.some(
                            (c, i) => Math.abs(c - bytes[offset + i]!) > 4,
                          )
                        )
                          return (
                            'Unexpected Metal pixels at ' +
                            [point.x, y] +
                            ': ' +
                            bytes.slice(offset, offset + 4) +
                            ', expected ' +
                            point.expected
                          );
                      }
                    }
                    return '';
                  },
                  points,
                );
                return !mismatch;
              },
              { timeout: 26000, interval: 500 },
            )
            .catch((error) => {
              throw new Error(mismatch, { cause: error });
            });
        };
        const mutations: Record<string, StagedResult> = {};
        report.agentMutations = mutations;
        const app = await appIdentity();
        // Every arm runs in this one binary; only a release webview over tauri:// counts.
        if (app.protocol !== 'tauri:')
          throw new Error(
            `The ABBA protocol measures the packaged app, not ${app.protocol}`,
          );
        const blocks: ProtocolBlock[] = [];
        report.protocol = {
          seed: PROTOCOL.seed,
          periodsMs: PROTOCOL.periodsMs,
          writes: PROTOCOL.writes,
          gestures: PROTOCOL.gestures,
          freshProcess: FRESH_PROCESS,
          maxLoad: PROTOCOL.maxLoad,
          operation,
          app,
          blocks,
        };
        const random = seededRandom(PROTOCOL.seed);
        /** One turn: arm the write clock, drive a gesture that outlasts it, record. */
        const turn = async (
          gesture: ProtocolGesture,
          arm: 'agent' | 'plain',
          periodMs: number,
          label: string,
        ) => {
          await position();
          const input = gesture === 'drag' ? 'pointerdown' : 'wheel';
          await browser.execute(
            (options: StagedOptions) =>
              (
                window as unknown as ProbeWindow
              ).__crystalPerf!.armStagedMutation(options),
            {
              input,
              operation,
              presentation: arm,
              periodMs,
              writes: PROTOCOL.writes,
            } as const,
          );
          try {
            if (operation === 'edit' && verifyPixels)
              await checkStagedPixels(true);
            // A constant tick for longer than the schedule plus its first receipt and tail.
            const ticks = Math.ceil(
              (PROTOCOL.writes * periodMs + 2500) / PROTOCOL_TICK_MS,
            );
            // Odd: the camera must end away from where it started (wheel() checks it moved).
            const legs = Math.ceil(ticks / PROTOCOL_LEG_TICKS) | 1;
            await measure(
              label,
              async () => {
                if (gesture === 'drag')
                  await zigzagDrag(
                    at(1600 * scale, 220 * scale),
                    legs,
                    PROTOCOL_LEG_TICKS,
                  );
                else if (gesture === 'zoom')
                  await wheel(
                    PROTOCOL_LEG_TICKS,
                    { deltaY: 2 },
                    'Meta',
                    legs,
                    PROTOCOL_TICK_MS,
                  );
                else
                  await wheel(
                    PROTOCOL_LEG_TICKS,
                    { deltaX: 6, deltaY: 2 },
                    undefined,
                    legs,
                    PROTOCOL_TICK_MS,
                  );
                mutations[label] = JSON.parse(
                  await browser.execute(async () =>
                    JSON.stringify(
                      await (
                        window as unknown as ProbeWindow
                      ).__crystalPerf!.endStagedInput(),
                    ),
                  ),
                );
              },
              0,
            );
            if (
              process.env.CRYSTAL_PERF_FUNCTIONS === '1' &&
              arm === 'agent' &&
              !Object.keys(mutations[label]?.functionTimings ?? {}).length
            )
              throw new Error(
                'The diagnostic build did not record function timings during ' +
                  label,
              );
            if (verifyPixels) {
              await position();
              await checkStagedPixels(false, mutations[label]);
            }
          } finally {
            await browser.execute(() =>
              (
                window as unknown as ProbeWindow
              ).__crystalPerf!.finishStagedMutation(),
            );
          }
          if (gesture === 'drag') await harness.input.keyboard.press('Meta+z');
        };
        let processIndex = 0;
        const warmUp = async () => {
          // One unrecorded agent turn per process: shader, cache and JIT warm-up.
          const label = `${PROTOCOL.gestures[0]}-staged-${operation}-agent-warmup-p${processIndex}`;
          await turn(
            PROTOCOL.gestures[0]!,
            'agent',
            PROTOCOL.periodsMs[0]!,
            label,
          );
        };
        await warmUp();
        for (let index = 0; index < PROTOCOL.blocks; index++) {
          if (FRESH_PROCESS && index > 0) {
            report.reopens = [
              ...((report.reopens as number[] | undefined) ?? []),
              await reopen((report.load as { nodes: number }).nodes, mirror),
            ];
            processIndex++;
            await warmUp();
          }
          const block: ProtocolBlock = {
            index,
            process: processIndex,
            loadGate: await waitForLoad(),
            environment: captureEnvironment(),
            turns: [],
          };
          blocks.push(block);
          save();
          for (const periodMs of PROTOCOL.periodsMs) {
            for (const gesture of PROTOCOL.gestures) {
              const order = random() < 0.5 ? ABBA : BAAB;
              let slot = 0;
              for (const [slotIndex, arm] of order.entries()) {
                const label = `${gesture}-staged-${operation}-${arm}-T${periodMs}-b${index}-${slotIndex}`;
                block.turns.push({
                  label,
                  arm,
                  periodMs,
                  gesture,
                  position: slotIndex,
                  aaSlot: arm === 'plain' ? slot++ : undefined,
                });
                save();
                await turn(gesture, arm, periodMs, label);
              }
            }
          }
          block.environmentAfter = captureEnvironment();
          save();
        }
        return;
      }
      if (agentEditing) {
        let controlTarget: string | null = null;
        const edits: Record<string, unknown> = {};
        report.agentEdits = edits;
        for (const gesture of ['pan', 'zoom', 'drag'] as const) {
          for (const editing of [false, true]) {
            await frameFirstBoard(1);
            const label = `${gesture}-${editing ? 'agent-edit' : 'control'}`;
            if (editing)
              await browser.execute(
                (drag: boolean) =>
                  (
                    window as unknown as ProbeWindow
                  ).__crystalPerf!.armAgentEdit(drag ? 'pointerdown' : 'wheel'),
                gesture === 'drag',
              );
            await measure(label, () =>
              gesture === 'drag'
                ? dragFirstRoot(1, 300)
                : wheel(
                    24,
                    gesture === 'pan'
                      ? { deltaX: 96, deltaY: 24 }
                      : { deltaY: 6 },
                    gesture === 'zoom' ? 'Meta' : undefined,
                    15,
                  ),
            );
            if (gesture === 'drag') {
              const target = (await state()).singleSelectedId;
              if (!target || (editing && target !== controlTarget))
                throw new Error(
                  `Agent gesture moved a different target: ${controlTarget} → ${target}`,
                );
              if (!editing) {
                controlTarget = target;
                await harness.input.keyboard.press('Meta+z');
              }
            }
            if (editing) {
              const result = await browser.execute(() =>
                (
                  window as unknown as ProbeWindow
                ).__crystalPerf!.finishAgentEdit(),
              );
              edits[label] = result;
              save();
              if (!result.targets || !result.inputBefore || !result.inputAfter)
                throw new Error(
                  `Agent document edit and motion did not overlap: ${JSON.stringify(result)}`,
                );
            }
          }
        }
        return;
      }

      if (process.env.CRYSTAL_PERF_AGENT_LOADING === '1') {
        const frames = [0, 1, 2].map((index) => `modern-board-${index}`);
        const targets = frames.map((id) => id + '-card-0');
        const scale = Math.min(canvas.width / 4700, canvas.height / 2200);
        const position = () => {
          origin = { x: center.x - 2130 * scale, y: center.y - 900 * scale };
          return setViewport(origin.x, origin.y, scale);
        };
        const readFrames = () =>
          browser.execute(() =>
            (
              window as unknown as ProbeWindow
            ).__crystalPerf!.workingAgentFrames(),
          );
        const verify = async (wanted: string[]) => {
          await browser.waitUntil(
            async () =>
              JSON.stringify(await readFrames()) === JSON.stringify(wanted),
            {
              timeout: 10000,
              timeoutMsg:
                'Renderer working outlines differ from ' + wanted.join(', '),
            },
          );
        };
        report.agentFrameTargets = targets;
        for (const gesture of ['pan', 'zoom', 'drag'] as const) {
          let dragTarget: string | null = null;
          for (const [index, loading] of [false, true, true, false].entries()) {
            await position();
            if (loading)
              await browser.execute(
                (ids: string[]) =>
                  (
                    window as unknown as ProbeWindow
                  ).__crystalPerf!.beginAgentLoading(ids),
                targets,
              );
            try {
              await verify(loading ? frames : []);
              await measure(
                `${gesture}-three-frames-${loading ? 'working' : 'control'}-${index}`,
                () =>
                  gesture === 'drag'
                    ? dragFirstRoot(
                        scale,
                        55,
                        undefined,
                        at(1600 * scale, 220 * scale),
                      )
                    : gesture === 'pan'
                      ? wheel(12, { deltaX: 32, deltaY: 8 }, undefined, 7)
                      : wheel(12, { deltaY: 6 }, 'Meta', 7),
              );
              await verify(loading ? frames : []);
              if (gesture === 'drag') {
                const target = (await state()).singleSelectedId;
                if (!target || (dragTarget && target !== dragTarget))
                  throw new Error('Mismatched drag target ' + target);
                dragTarget = target;
                await harness.input.keyboard.press('Meta+z');
              }
            } finally {
              if (loading) {
                await browser.execute(() =>
                  (
                    window as unknown as ProbeWindow
                  ).__crystalPerf!.endAgentLoading(),
                );
                await verify([]);
              }
            }
          }
        }
        return;
      }

      if (PERF_FILE) {
        // ── a user's file: select all, copy, paste, doubling every round ──
        await frameFirstBoard(0.05);
        const sceneMemory = (): number =>
          Math.round(Math.max(0, ...webContentFootprints().values()));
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
      await frameFirstBoard(1);
      await measure('idle', () =>
        browser.pause(Number(process.env.CRYSTAL_PERF_IDLE_MS ?? 1000)),
      );
      if (sceneId.startsWith('effects-')) {
        // Start over card content on board zero. Every leg crosses the same
        // populated corridor, then immediately reverses in the same input stream.
        // Fast pans cross several cards per refresh. The narrow zoom is anchored
        // on the same photo and its layered chart throughout.
        const centeredOnChart = (scale: number) =>
          setViewport(
            canvas.width / 2 - 120 * scale,
            canvas.height / 2 - 220 * scale,
            scale,
          );
        for (const [speed, panStep, zoomStep] of [
          ['fast', 96, 12],
          ['slow', 8, 2],
        ] as const) {
          await centeredOnChart(0.5);
          await measure(`pan-${speed}-reversals`, () =>
            wheel(
              1536 / panStep,
              { deltaX: panStep, deltaY: panStep / 4 },
              undefined,
              5,
            ),
          );
          await centeredOnChart(1);
          await measure(`zoom-${speed}-reversals`, () =>
            wheel(144 / zoomStep, { deltaY: zoomStep }, 'Meta', 9),
          );
        }
        await frameFirstBoard(1);
      }
      // Three seconds of continuous trackpad scrolling / zooming each.
      await measure('pan@1', () => wheel(360, { deltaX: 10, deltaY: 14 }));
      await frameFirstBoard(0.1);
      await measure('pan@0.1', () => wheel(360, { deltaX: 10, deltaY: 14 }));
      await frameFirstBoard(0.02);
      await measure('pan@0.02', () => wheel(360, { deltaX: 4, deltaY: 14 }));
      await frameFirstBoard(1);
      await measure('zoom-out', () => wheel(270, { deltaY: 4 }, 'Meta'));
      await measure('zoom-in', () => wheel(270, { deltaY: -4 }, 'Meta'));

      // ── pointing ──────────────────────────────────────────────────────────
      await frameFirstBoard(1);
      await measure('hover@1', async () => {
        const composer = harness.input.sequence();
        for (let frame = 0; frame < 120; frame++) {
          composer
            .movePointerToViewport(
              at(grab.x - 240 + frame * 4, grab.y - 120 + frame * 2),
            )
            .pause(FRAME_MS);
        }
        await composer.perform();
      });
      // The first click and the first drag of a session, then the same drag
      // again: what a first interaction costs over a repeated one.
      await measure('click-one@1', async () => {
        const composer = harness.input.sequence();
        composer
          .movePointerToViewport(at(grab.x, grab.y))
          .pause(100)
          .pointerDown()
          .pause(60)
          .pointerUp();
        await composer.perform();
        if ((await state()).selected !== 1)
          throw new Error('Click did not select one element');
      });
      for (const label of ['drag-one@1', 'drag-one-again@1']) {
        if (await measure(label, () => dragFirstRoot(1, 120)))
          await harness.input.keyboard.press('Meta+z');
      }
      await harness.input.keyboard.press('Escape');

      // ── many: marquee from the empty band left of the scene ───────────────
      await frameFirstBoard(0.02);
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
      if (
        !SKIP.some((skip) => 'marquee-many@0.02'.includes(skip)) &&
        (await state()).selected < 2
      )
        throw new Error('Marquee did not select multiple elements');
      const resizeLabel = 'resize-many@0.02';
      if (!SKIP.some((skip) => resizeLabel.includes(skip))) {
        const snapshot = (ids?: string[]) =>
          browser.execute(
            (refs: string[] | null) =>
              (window as unknown as ProbeWindow).__crystalPerf!.resizeState(
                refs ?? undefined,
              ),
            ids ?? null,
          );
        const before = await snapshot();
        if (before.boxes.length < 2)
          throw new Error('Multi-resize requires a marquee selection');
        const left = before.boxes.reduce(
          (min, box) => Math.min(min, box.x),
          Infinity,
        );
        const top = before.boxes.reduce(
          (min, box) => Math.min(min, box.y),
          Infinity,
        );
        let inputFailure: unknown;
        try {
          await measure(resizeLabel, () =>
            dragFirstRoot(0.02, 36, undefined, at(left * 0.02, top * 0.02)),
          );
        } catch (error) {
          // A mouse-up acknowledgment can time out after the document commit.
          inputFailure = error;
        }
        try {
          const after = await snapshot(before.selected);
          const originals = new Map(before.boxes.map((box) => [box.id, box]));
          const resized = after.boxes.filter((box) => {
            const original = originals.get(box.id)!;
            return (
              box.width !== original.width || box.height !== original.height
            );
          }).length;
          const result = {
            selected: before.selected.length,
            resized,
            undoRestored: false,
            depthBefore: before.undoDepth,
            depthAfter: after.undoDepth,
            action: after.undoLabel,
          };
          report.resize = result;
          save();
          if (after.undoDepth > before.undoDepth) {
            await harness.input.keyboard.press('Meta+z');
            const readDepth = () =>
              browser.execute(
                () =>
                  (window as unknown as ProbeWindow).__crystalPerf!.resizeState(
                    [],
                  ).undoDepth,
              );
            await browser
              .waitUntil(async () => (await readDepth()) <= before.undoDepth, {
                timeout: 30_000,
                interval: 100,
              })
              .catch(() => false);
            const undone = await snapshot(before.selected);
            const current = new Map(undone.boxes.map((box) => [box.id, box]));
            const differences = before.boxes.filter(
              (box) =>
                JSON.stringify(current.get(box.id)) !== JSON.stringify(box),
            );
            result.undoRestored =
              differences.length === 0 && undone.undoDepth === before.undoDepth;
            Object.assign(result, {
              depthAfterUndo: undone.undoDepth,
              selectionRestored:
                JSON.stringify(undone.selected) ===
                JSON.stringify(before.selected),
              changedAfterUndo: differences.length,
              examples: differences.slice(0, 3).map((box) => ({
                before: box,
                after: current.get(box.id) ?? null,
              })),
            });
            save();
          }
          if (resized < 2 || !result.undoRestored)
            throw new Error(
              `Multi-resize or undo failed: ${JSON.stringify(result)}`,
            );
        } finally {
          // eslint-disable-next-line no-unsafe-finally -- The input's failure is the cause of the others.
          if (inputFailure) throw inputFailure;
        }
      }
      // At 2% the first chart is only 2.4px from the selection's left edge.
      // Grab farther inside the selected board to clear the resize handles.
      const multiStart = (scale: number) =>
        at(Math.max(24, grab.x * scale), Math.max(20, grab.y * scale));
      const manyStart = multiStart(0.02);
      const moved = await measure('drag-many@0.02', () =>
        dragFirstRoot(0.02, 120, undefined, manyStart),
      );
      // The ordinary drag left the selection under its release point.
      const duplicateStart = moved
        ? viewportPoint(manyStart.x + 240, manyStart.y + 120)
        : manyStart;
      await measure('alt-drag-many@0.02', () =>
        dragFirstRoot(0.02, 90, 'Alt', duplicateStart),
      );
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
      await measure(
        'drag-all@0.02',
        () => dragFirstRoot(0.02, 120, undefined, multiStart(0.02)),
        3000,
      );
      await measure(
        'undo-drag-all',
        () => harness.input.keyboard.press('Meta+z'),
        3000,
      );
      await frameFirstBoard(1);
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
