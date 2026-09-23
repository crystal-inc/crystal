import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative } from 'node:path';

import { browser } from '@wdio/globals';

import type { ExecutionContext } from '../../../config/executionProfile.ts';
import {
  visualAdapterKey,
  type VisualAdapterKey,
} from '../../core/runtime/adapters.ts';
import type { E2ETarget } from '../../core/runtime/target.ts';
import type { AutomationProfile } from '../../core/runtime/automationProfile.ts';
import { currentTestFile } from '../../core/runtime/testFile.ts';
import { recordArtifactError } from '../../../reporting/failureArtifacts/state.ts';
import { isVisualBaselineUpdate } from '../../../config/visualBaseline.ts';
import {
  macOsVisualArtifactPaths,
  macOsVisualBaselinePath,
  visualBaselineDirectory,
} from './baselinePaths.ts';
import { assertVisualTag, E2E_ROOT } from './visualArtifacts.ts';
import {
  comparePngs,
  validateMacOsScreenshot,
  type PngComparison,
} from './pngComparison.ts';

const MAX_MISMATCH_PERCENT = 0.5;

function assertMismatch(tag: string, mismatch: number): void {
  if (mismatch > MAX_MISMATCH_PERCENT) {
    throw new Error(
      `Canvas visual ${JSON.stringify(tag)} differs by ${mismatch}%; maximum is ${MAX_MISMATCH_PERCENT}%`,
    );
  }
}

async function matchMacOsCanvasVisual(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  execution: ExecutionContext,
  root: WebdriverIO.Element,
  tag: string,
  specFile: string,
): Promise<void> {
  const baselinePath = macOsVisualBaselinePath(
    target,
    automationProfile,
    execution,
    tag,
    specFile,
  );
  const actualPng = Buffer.from(
    await browser.takeElementScreenshot(root.elementId),
    'base64',
  );

  if (isVisualBaselineUpdate()) {
    validateMacOsScreenshot(actualPng);
    await mkdir(dirname(baselinePath), { recursive: true });
    await writeFile(baselinePath, actualPng);
    return;
  }

  let baselinePng: Buffer;
  try {
    baselinePng = await readFile(baselinePath);
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      const { actual } = macOsVisualArtifactPaths(
        target,
        automationProfile,
        execution,
        tag,
      );
      await mkdir(dirname(actual), { recursive: true })
        .then(() => writeFile(actual, actualPng))
        .catch((writeError: unknown) => {
          recordArtifactError(relative(E2E_ROOT, actual), writeError);
        });
      throw new Error(
        `Missing ${execution.profile.visualBaselineKey} visual baseline at ${baselinePath}`,
        { cause: error },
      );
    }
    throw error;
  }

  const artifacts = macOsVisualArtifactPaths(
    target,
    automationProfile,
    execution,
    tag,
  );
  const writeDiagnostics = async (diffPng?: Uint8Array): Promise<void> => {
    const files = [
      [artifacts.actual, actualPng],
      [artifacts.expected, baselinePng],
      ...(diffPng === undefined ? [] : ([[artifacts.diff, diffPng]] as const)),
    ] as const;
    const results = await Promise.allSettled(
      files.map(async ([path, contents]) => {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, contents);
      }),
    );
    for (const [index, result] of results.entries()) {
      if (result.status !== 'rejected') continue;
      const file = files[index];
      if (file !== undefined) {
        recordArtifactError(relative(E2E_ROOT, file[0]), result.reason);
      }
    }
  };

  let comparison: PngComparison;
  try {
    comparison = comparePngs(actualPng, baselinePng);
  } catch (error: unknown) {
    await writeDiagnostics();
    throw error;
  }
  if (comparison.mismatch > MAX_MISMATCH_PERCENT) {
    await writeDiagnostics(comparison.diffPng);
  }
  assertMismatch(tag, comparison.mismatch);
}

export async function matchCanvasVisual(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  execution: ExecutionContext,
  root: WebdriverIO.Element,
  tag: string,
  specFile: string = currentTestFile(),
): Promise<void> {
  assertVisualTag(tag);
  await VISUAL_ADAPTERS[visualAdapterKey(target, automationProfile)](
    target,
    automationProfile,
    execution,
    root,
    tag,
    specFile,
  );
}

type VisualAdapter = (
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  execution: ExecutionContext,
  root: WebdriverIO.Element,
  tag: string,
  specFile: string,
) => Promise<void>;

const VISUAL_ADAPTERS: Record<VisualAdapterKey, VisualAdapter> = {
  'web-wdio-visual': async (
    _target,
    _automationProfile,
    execution,
    root,
    tag,
    specFile,
  ) => {
    const mismatch = await browser.checkElement(root, tag, {
      baselineFolder: visualBaselineDirectory(specFile, execution),
      ignoreAntialiasing: true,
    });
    if (typeof mismatch !== 'number') {
      throw new Error(
        'Canvas visual comparison requires a single-browser numeric mismatch result',
      );
    }
    assertMismatch(tag, mismatch);
  },
  'macos-png': matchMacOsCanvasVisual,
};
