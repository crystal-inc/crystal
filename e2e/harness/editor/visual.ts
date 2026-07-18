import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { browser } from "@wdio/globals";
import { decode, encode, type DecodedPng } from "fast-png";
import pixelmatch from "pixelmatch";

import type { ExecutionContext } from "../../config/executionProfile.js";
import { visualAdapterKey, type VisualAdapterKey } from "../core/adapters.js";
import type { E2ETarget } from "../core/target.js";
import { recordArtifactError } from "../core/artifacts.js";
import { isVisualBaselineUpdate } from "../core/visualBaselineUpdate.js";

const MAX_MISMATCH_PERCENT = 0.5;
const SAFE_VISUAL_TAG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const e2eRoot = fileURLToPath(new URL("../..", import.meta.url));

/**
 * Committed native visual-baseline root (`e2e/baselines`). Injectable as the
 * trailing `baselinesRoot` argument on the native comparator so unit tests can
 * redirect it to a throwaway temp dir instead of writing into the committed tree.
 */
const BASELINES_ROOT = resolve(e2eRoot, "baselines");

function assertVisualTag(tag: string): void {
  if (!SAFE_VISUAL_TAG.test(tag)) {
    throw new Error(
      `Canvas visual tag must be safe lowercase kebab-case; received ${JSON.stringify(tag)}`,
    );
  }
}

export function macOsVisualBaselinePath(
  target: Readonly<E2ETarget>,
  execution: ExecutionContext,
  tag: string,
  baselinesRoot: string = BASELINES_ROOT,
): string {
  if (visualAdapterKey(target) !== "macos-png") {
    throw new Error(
      `Native Mac2 baseline requires the macOS target; received ${target.id}`,
    );
  }
  if (execution.profile.targetId !== target.id) {
    throw new Error("Visual execution profile does not belong to its target");
  }
  assertVisualTag(tag);
  return resolve(
    baselinesRoot,
    execution.profile.visualBaselineKey,
    `${tag}.png`,
  );
}

export interface MacOsVisualArtifactPaths {
  readonly actual: string;
  readonly expected: string;
  readonly diff: string;
}

export function macOsVisualArtifactPaths(
  target: Readonly<E2ETarget>,
  execution: ExecutionContext,
  tag: string,
): MacOsVisualArtifactPaths {
  if (visualAdapterKey(target) !== "macos-png") {
    throw new Error(
      `Native Mac2 visual artifacts require the macOS target; received ${target.id}`,
    );
  }
  if (execution.profile.targetId !== target.id) {
    throw new Error("Visual execution profile does not belong to its target");
  }
  assertVisualTag(tag);
  const root = resolve(
    e2eRoot,
    "artifacts",
    execution.profile.key,
    execution.runId,
    "visual",
  );
  return Object.freeze({
    actual: resolve(root, "actual", `${tag}.png`),
    expected: resolve(root, "expected", `${tag}.png`),
    diff: resolve(root, "diff", `${tag}.png`),
  });
}

function decodePng(png: Buffer, label: string): DecodedPng {
  try {
    return decode(png);
  } catch (error: unknown) {
    throw new Error(`${label} is not a valid PNG`, { cause: error });
  }
}

/**
 * Decode a macOS element-screenshot PNG to packed RGBA8. A real Mac2 element
 * screenshot is ALWAYS an 8-bit RGB or RGBA PNG, so this decoder handles only
 * those two shapes and FAILS LOUD on anything else (grayscale, indexed palette,
 * a tRNS transparency chunk, or a non-8-bit depth) — an unexpected shape is a
 * bug to surface, not a representation to silently guess at.
 */
function rgba8(image: DecodedPng, label: string): Uint8Array {
  if (image.palette !== undefined) {
    throw new Error(
      `${label} must be an 8-bit RGB or RGBA PNG; indexed-palette PNGs are unsupported`,
    );
  }
  if (image.transparency !== undefined) {
    throw new Error(
      `${label} must be an 8-bit RGB or RGBA PNG; a tRNS transparency chunk is unsupported`,
    );
  }
  if (image.depth !== 8) {
    throw new Error(
      `${label} must use 8-bit PNG channels; received depth ${image.depth}`,
    );
  }
  if (image.channels !== 3 && image.channels !== 4) {
    throw new Error(
      `${label} must be an 8-bit RGB or RGBA PNG; received ${image.channels} channels`,
    );
  }

  const channels = image.channels;
  const { data } = image;
  const pixelCount = image.width * image.height;
  if (data.length !== pixelCount * channels) {
    throw new Error(
      `${label} PNG payload length does not match its dimensions`,
    );
  }

  const rgba = new Uint8Array(pixelCount * 4);
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const source = pixel * channels;
    const destination = pixel * 4;
    rgba[destination] = data[source] ?? 0;
    rgba[destination + 1] = data[source + 1] ?? 0;
    rgba[destination + 2] = data[source + 2] ?? 0;
    rgba[destination + 3] = channels === 4 ? (data[source + 3] ?? 255) : 255;
  }
  return rgba;
}

interface PngComparison {
  readonly mismatch: number;
  readonly diffPng: Uint8Array;
}

function comparePngs(actualPng: Buffer, baselinePng: Buffer): PngComparison {
  const actual = decodePng(actualPng, "Actual Mac2 canvas screenshot");
  const baseline = decodePng(baselinePng, "macos-metal visual baseline");
  if (actual.width !== baseline.width || actual.height !== baseline.height) {
    throw new Error(
      `Canvas visual dimensions differ: actual ${actual.width}x${actual.height}, baseline ${baseline.width}x${baseline.height}`,
    );
  }

  const diff = new Uint8Array(actual.width * actual.height * 4);
  const differentPixels = pixelmatch(
    rgba8(actual, "Actual Mac2 canvas screenshot"),
    rgba8(baseline, "macos-metal visual baseline"),
    diff,
    actual.width,
    actual.height,
    { includeAA: false, threshold: 0.1 },
  );
  return {
    mismatch: (differentPixels / (actual.width * actual.height)) * 100,
    diffPng: encode({
      width: actual.width,
      height: actual.height,
      channels: 4,
      depth: 8,
      data: diff,
    }),
  };
}

function assertMismatch(tag: string, mismatch: number): void {
  if (mismatch > MAX_MISMATCH_PERCENT) {
    throw new Error(
      `Canvas visual ${JSON.stringify(tag)} differs by ${mismatch}%; maximum is ${MAX_MISMATCH_PERCENT}%`,
    );
  }
}

async function matchMacOsCanvasVisual(
  target: Readonly<E2ETarget>,
  execution: ExecutionContext,
  root: WebdriverIO.Element,
  tag: string,
  baselinesRoot: string,
): Promise<void> {
  const baselinePath = macOsVisualBaselinePath(
    target,
    execution,
    tag,
    baselinesRoot,
  );
  const actualPng = Buffer.from(
    await browser.takeElementScreenshot(root.elementId),
    "base64",
  );

  if (isVisualBaselineUpdate()) {
    rgba8(
      decodePng(actualPng, "Actual Mac2 canvas screenshot"),
      "Actual Mac2 canvas screenshot",
    );
    await mkdir(dirname(baselinePath), { recursive: true });
    await writeFile(baselinePath, actualPng);
    return;
  }

  let baselinePng: Buffer;
  try {
    baselinePng = await readFile(baselinePath);
  } catch (error: unknown) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      const { actual } = macOsVisualArtifactPaths(target, execution, tag);
      await mkdir(dirname(actual), { recursive: true })
        .then(() => writeFile(actual, actualPng))
        .catch((writeError: unknown) => {
          recordArtifactError(relative(e2eRoot, actual), writeError);
        });
      throw new Error(
        `Missing ${execution.profile.visualBaselineKey} visual baseline at ${baselinePath}`,
        { cause: error },
      );
    }
    throw error;
  }

  const artifacts = macOsVisualArtifactPaths(target, execution, tag);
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
      if (result.status !== "rejected") continue;
      const file = files[index];
      if (file !== undefined) {
        recordArtifactError(relative(e2eRoot, file[0]), result.reason);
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
  execution: ExecutionContext,
  root: WebdriverIO.Element,
  tag: string,
  baselinesRoot: string = BASELINES_ROOT,
): Promise<void> {
  assertVisualTag(tag);
  await VISUAL_ADAPTERS[visualAdapterKey(target)](
    target,
    execution,
    root,
    tag,
    baselinesRoot,
  );
}

type VisualAdapter = (
  target: Readonly<E2ETarget>,
  execution: ExecutionContext,
  root: WebdriverIO.Element,
  tag: string,
  baselinesRoot: string,
) => Promise<void>;

const VISUAL_ADAPTERS: Record<VisualAdapterKey, VisualAdapter> = {
  "web-wdio-visual": async (_target, _execution, root, tag) => {
    const mismatch = await browser.checkElement(root, tag, {
      ignoreAntialiasing: true,
    });
    if (typeof mismatch !== "number") {
      throw new Error(
        "Canvas visual comparison requires a single-browser numeric mismatch result",
      );
    }
    assertMismatch(tag, mismatch);
  },
  "macos-png": matchMacOsCanvasVisual,
};
