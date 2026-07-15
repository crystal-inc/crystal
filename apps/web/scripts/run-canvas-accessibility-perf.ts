import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { cpus, release, totalmem } from 'node:os';
import { dirname } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import {
  aggregateComparison,
  assertBrowserFingerprint,
  assertDisabledAccessibilityRoot,
  buildPairedOrder,
  createEmptyCheckpoint,
  evaluateStatisticalGate,
  identitiesFor,
  parseRunnerArgs,
  validateCheckpoint,
  validateTargetSample,
  type FullBenchResult,
  type BrowserFingerprint,
  type PairedSample,
  type PerfCheckpoint,
  type RunnerConfig,
  type TargetSample,
} from './canvas-accessibility-perf.js';

const RESULT_TIMEOUT_MS = 180_000;
const ACCESSIBILITY_ROOT = '[data-canvas-accessibility-root]';
const CHROMIUM_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--disable-dev-shm-usage',
] as const;

const require = createRequire(import.meta.url);
const playwrightVersion = (require('@playwright/test/package.json') as { version: string }).version;
const cpuInfo = cpus();
const STATIC_RUNTIME_FINGERPRINT = {
  nodeVersion: process.version,
  platform: process.platform,
  arch: process.arch,
  osRelease: release(),
  playwrightVersion,
  chromiumExecutablePath: chromium.executablePath(),
  cpuModel: cpuInfo[0]?.model ?? 'unknown',
  logicalCpuCount: cpuInfo.length,
  totalMemoryBytes: totalmem(),
} as const;

async function launchBrowser(headed: boolean): Promise<Browser> {
  return chromium.launch({
    channel: 'chromium',
    headless: !headed,
    args: [...CHROMIUM_ARGS],
  });
}

function fingerprintBrowser(browser: Browser): BrowserFingerprint {
  return {
    channel: 'chromium',
    launchArgs: [...CHROMIUM_ARGS],
    version: browser.version(),
    ...STATIC_RUNTIME_FINGERPRINT,
  };
}

function benchUrl(baseUrl: string, scene: string): string {
  return new URL(`/bench/${encodeURIComponent(scene)}`, `${baseUrl}/`).toString();
}

async function assertAccessibilityDisabled(page: Page): Promise<TargetSample['accessibility']> {
  // Root discovery is the only document-level query. Descendants are queried
  // only through that root when needed, never through a global selector. In
  // disabled mode any root is already a failure, so do not enumerate a large
  // accidental subtree before failing.
  const root = page.locator(ACCESSIBILITY_ROOT);
  const rootCount = await root.count();
  return assertDisabledAccessibilityRoot(rootCount);
}

async function clickRunAndCollect(page: Page, previousDate?: string): Promise<FullBenchResult> {
  const run = page.getByRole('button', { name: 'RUN', exact: true });
  await run.waitFor({ state: 'visible', timeout: RESULT_TIMEOUT_MS });
  await run.click({ timeout: RESULT_TIMEOUT_MS });
  await page.waitForFunction(
    (prior) => {
      const result = (globalThis as unknown as { __BENCH_RESULT__?: FullBenchResult }).__BENCH_RESULT__;
      return result !== undefined && result.env.date !== prior;
    },
    previousDate,
    { timeout: RESULT_TIMEOUT_MS },
  );
  const result = await page.evaluate(
    () => (globalThis as unknown as { __BENCH_RESULT__?: FullBenchResult }).__BENCH_RESULT__,
  );
  if (!result) throw new Error('visible RUN completed without publishing a BenchResult');
  return result;
}

async function measureTarget(
  browser: Browser,
  baseUrl: string,
  scene: string,
  temperature: RunnerConfig['temperature'],
  target: 'before' | 'after',
): Promise<TargetSample> {
  // Every target/replicate receives a new isolated HTTP cache, storage area,
  // page and document. The preference is installed before any app script runs.
  const context = await browser.newContext();
  await context.addInitScript(() => {
    const storage = (globalThis as unknown as { localStorage: { setItem(key: string, value: string): void } })
      .localStorage;
    storage.setItem('editor:canvasAccessibility', 'false');
  });
  const page = await context.newPage();
  try {
    await page.goto(benchUrl(baseUrl, scene), { waitUntil: 'domcontentloaded', timeout: RESULT_TIMEOUT_MS });
    const accessibility = await assertAccessibilityDisabled(page);

    let result: FullBenchResult;
    if (temperature === 'warm') {
      const warmup = await clickRunAndCollect(page);
      result = await clickRunAndCollect(page, warmup.env.date);
    } else {
      result = await clickRunAndCollect(page);
    }

    await assertAccessibilityDisabled(page);
    const sample: TargetSample = { result, accessibility };
    validateTargetSample(sample, scene, target, config, `${scene} live ${target}`);
    return sample;
  } finally {
    await context.close();
  }
}

async function measurePair(
  runBrowser: Browser | null,
  expectedFingerprint: BrowserFingerprint,
  config: RunnerConfig,
  scene: string,
  replicate: number,
  order: PairedSample['order'],
): Promise<PairedSample> {
  const samples = {} as Pick<PairedSample, 'before' | 'after'>;
  const targets = order === 'before-first' ? (['before', 'after'] as const) : (['after', 'before'] as const);
  for (const target of targets) {
    const baseUrl = target === 'before' ? config.beforeUrl : config.afterUrl;
    console.error(`[perf] ${scene} ${replicate + 1}/${config.replicates} ${target} (${config.temperature})`);
    if (config.browserLifetime === 'target') {
      const targetBrowser = await launchBrowser(config.headed);
      try {
        assertBrowserFingerprint(fingerprintBrowser(targetBrowser), expectedFingerprint);
        samples[target] = await measureTarget(
          targetBrowser,
          baseUrl,
          scene,
          config.temperature,
          target,
        );
      } finally {
        await targetBrowser.close();
      }
    } else {
      if (!runBrowser) throw new Error('run browser lifetime requires one shared browser process');
      samples[target] = await measureTarget(
        runBrowser,
        baseUrl,
        scene,
        config.temperature,
        target,
      );
    }
  }
  return { replicate, order, ...samples };
}

function serialize(value: unknown): string {
  return JSON.stringify(
    value,
    (_key, item: unknown) =>
      typeof item === 'number' && !Number.isFinite(item) ? String(item) : item,
    2,
  );
}

let atomicWriteSequence = 0;

async function writeAtomically(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}-${atomicWriteSequence += 1}`;
  try {
    await writeFile(temporary, `${serialize(value)}\n`, { encoding: 'utf8', flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function loadCheckpoint(
  config: RunnerConfig,
  browser: BrowserFingerprint,
): Promise<PerfCheckpoint> {
  if (config.output === null) return createEmptyCheckpoint(config, browser);
  let contents: string;
  try {
    contents = await readFile(config.output, 'utf8');
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') return createEmptyCheckpoint(config, browser);
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents) as unknown;
  } catch (error) {
    throw new Error(`corrupt checkpoint at ${config.output}: invalid JSON`, { cause: error });
  }
  return validateCheckpoint(parsed, config, browser);
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error;
}

async function run(config: RunnerConfig) {
  // Launch a probe first so checkpoint identity includes the actual executable
  // version, not only our requested channel and arguments. Run lifetime reuses
  // it; target lifetime closes it and verifies every fresh process against it.
  const probeBrowser = await launchBrowser(config.headed);
  const browserFingerprint = fingerprintBrowser(probeBrowser);
  const runBrowser = config.browserLifetime === 'run' ? probeBrowser : null;
  if (config.browserLifetime === 'target') await probeBrowser.close();
  try {
    const checkpoint = await loadCheckpoint(config, browserFingerprint);
    const scenes = [];
    for (const [sceneIndex, scene] of config.scenes.entries()) {
      const order = buildPairedOrder(config.replicates, config.seed + sceneIndex * 1009);
      const checkpointScene = checkpoint.scenes[sceneIndex]!;
      const pairs = checkpointScene.pairs;
      for (let replicate = pairs.length; replicate < config.replicates; replicate += 1) {
        pairs.push(
          await measurePair(
            runBrowser,
            browserFingerprint,
            config,
            scene,
            replicate,
            order[replicate]!,
          ),
        );
        checkpoint.artifactKind = 'checkpoint';
        if (config.output !== null) await writeAtomically(config.output, checkpoint);
      }
      const comparison = aggregateComparison(
        pairs.map((pair) => pair.before.result),
        pairs.map((pair) => pair.after.result),
        config.seed + sceneIndex * 1009,
        config.bootstrapSamples,
      );
      scenes.push({
        scene,
        pairs,
        comparison,
        statisticalVerdict: evaluateStatisticalGate(comparison, config.mode),
      });
    }
    const report = {
      schemaVersion: 1,
      artifactKind: 'final-report',
      config,
      identities: identitiesFor(config),
      browser: browserFingerprint,
      semantics: {
        replicate: 'fresh BrowserContext and Page for each target in every paired replicate',
        openTimeMs: 'cold navigation in a fresh context in both temperature modes',
        idle:
          config.temperature === 'cold'
            ? 'first visible RUN after cold navigation'
            : 'second visible RUN on the same page after one visible warm-up RUN',
        structuralInvariant: 'root queried once; disabled mode fails before descendant enumeration',
        browserLifetime:
          config.browserLifetime === 'run'
            ? 'one fingerprinted Chromium process for the complete run'
            : 'one fingerprint-verified Chromium process per target measurement',
      },
      scenes,
      statisticalVerdict:
        config.mode === 'smoke'
          ? 'not-evaluated-smoke'
          : config.mode === 'diagnostic'
            ? 'not-evaluated-diagnostic'
            : scenes.every((scene) => scene.statisticalVerdict === 'pass')
              ? 'pass'
              : 'fail',
    };
    if (config.output !== null) await writeAtomically(config.output, report);
    return report;
  } finally {
    await runBrowser?.close();
  }
}

const config = parseRunnerArgs(process.argv.slice(2));
const report = await run(config);
console.log(serialize(report));
if (report.statisticalVerdict === 'fail') process.exitCode = 1;
