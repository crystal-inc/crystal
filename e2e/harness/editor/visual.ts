import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { browser } from "@wdio/globals";
import { convertIndexedToRgb, decode, encode, type DecodedPng } from "fast-png";
import pixelmatch from "pixelmatch";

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

export function nativeVisualBaselinePath(
  target: Readonly<E2ETarget>,
  tag: string,
  baselinesRoot: string = BASELINES_ROOT,
): string {
  if (target.os !== "macos") {
    throw new Error(
      `Native Mac2 baseline requires the macOS target; received ${target.id}`,
    );
  }
  assertVisualTag(tag);
  return resolve(baselinesRoot, target.baselineKey, `${tag}.png`);
}

export interface NativeVisualArtifactPaths {
  readonly actual: string;
  readonly expected: string;
  readonly diff: string;
}

export function nativeVisualArtifactPaths(
  target: Readonly<E2ETarget>,
  tag: string,
): NativeVisualArtifactPaths {
  if (target.os !== "macos") {
    throw new Error(
      `Native Mac2 visual artifacts require the macOS target; received ${target.id}`,
    );
  }
  assertVisualTag(tag);
  const root = resolve(e2eRoot, "artifacts", target.id, "visual");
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

function assertChannelCount(
  channels: number,
  label: string,
): asserts channels is 1 | 2 | 3 | 4 {
  if (channels < 1 || channels > 4) {
    throw new Error(`${label} has unsupported PNG channel count ${channels}`);
  }
}

function transparencyAlpha(
  data: DecodedPng["data"],
  source: number,
  channels: 1 | 2 | 3 | 4,
  transparency: Uint16Array | undefined,
  label: string,
): number {
  if (transparency === undefined) return 255;
  if (channels === 1 && transparency.length === 1) {
    return data[source] === transparency[0] ? 0 : 255;
  }
  if (channels === 3 && transparency.length === 3) {
    return data[source] === transparency[0] &&
      data[source + 1] === transparency[1] &&
      data[source + 2] === transparency[2]
      ? 0
      : 255;
  }
  throw new Error(
    `${label} has invalid transparency data for ${channels} PNG channels`,
  );
}

function channelsToRgba8(
  data: DecodedPng["data"],
  pixelCount: number,
  channels: number,
  transparency: Uint16Array | undefined,
  label: string,
): Uint8Array {
  assertChannelCount(channels, label);

  if (data.length !== pixelCount * channels) {
    throw new Error(
      `${label} PNG payload length does not match its dimensions`,
    );
  }

  const rgba = new Uint8Array(pixelCount * 4);
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const source = pixel * channels;
    const destination = pixel * 4;
    const first = data[source];
    if (first === undefined) {
      throw new Error(`${label} PNG payload ended before pixel ${pixel}`);
    }

    if (channels <= 2) {
      rgba[destination] = first;
      rgba[destination + 1] = first;
      rgba[destination + 2] = first;
      rgba[destination + 3] =
        channels === 2
          ? (data[source + 1] ?? 255)
          : transparencyAlpha(data, source, channels, transparency, label);
    } else {
      rgba[destination] = first;
      rgba[destination + 1] = data[source + 1] ?? 0;
      rgba[destination + 2] = data[source + 2] ?? 0;
      rgba[destination + 3] =
        channels === 4
          ? (data[source + 3] ?? 255)
          : transparencyAlpha(data, source, channels, transparency, label);
    }
  }
  return rgba;
}

function rgba8(image: DecodedPng, label: string): Uint8Array {
  const pixelCount = image.width * image.height;
  if (image.palette !== undefined) {
    if (image.channels !== 1) {
      throw new Error(
        `${label} indexed PNG must use one index channel; received ${image.channels}`,
      );
    }
    const paletteChannels = image.palette[0]?.length;
    if (paletteChannels !== 3 && paletteChannels !== 4) {
      throw new Error(
        `${label} indexed PNG palette must contain RGB or RGBA colors`,
      );
    }
    if (image.palette.some((color) => color.length !== paletteChannels)) {
      throw new Error(
        `${label} indexed PNG palette has inconsistent color channels`,
      );
    }
    let expanded: Uint8Array;
    try {
      expanded = convertIndexedToRgb(image);
    } catch (error: unknown) {
      throw new Error(`${label} indexed PNG palette could not be expanded`, {
        cause: error,
      });
    }
    return channelsToRgba8(
      expanded,
      pixelCount,
      paletteChannels,
      undefined,
      label,
    );
  }

  if (image.depth !== 8) {
    throw new Error(
      `${label} must use 8-bit PNG channels; received depth ${image.depth}`,
    );
  }
  return channelsToRgba8(
    image.data,
    pixelCount,
    image.channels,
    image.transparency,
    label,
  );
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

async function matchMac2CanvasVisual(
  target: Readonly<E2ETarget>,
  root: WebdriverIO.Element,
  tag: string,
  baselinesRoot: string,
): Promise<void> {
  const baselinePath = nativeVisualBaselinePath(target, tag, baselinesRoot);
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
      const { actual } = nativeVisualArtifactPaths(target, tag);
      await mkdir(dirname(actual), { recursive: true })
        .then(() => writeFile(actual, actualPng))
        .catch((writeError: unknown) => {
          recordArtifactError(relative(e2eRoot, actual), writeError);
        });
      throw new Error(
        `Missing ${target.baselineKey} visual baseline at ${baselinePath}`,
        { cause: error },
      );
    }
    throw error;
  }

  const artifacts = nativeVisualArtifactPaths(target, tag);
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
  root: WebdriverIO.Element,
  tag: string,
  baselinesRoot: string = BASELINES_ROOT,
): Promise<void> {
  assertVisualTag(tag);
  if (target.id === "macos-metal") {
    await matchMac2CanvasVisual(target, root, tag, baselinesRoot);
    return;
  }

  const mismatch = await browser.checkElement(root, tag, {
    ignoreAntialiasing: true,
  });
  if (typeof mismatch !== "number") {
    throw new Error(
      "Canvas visual comparison requires a single-browser numeric mismatch result",
    );
  }
  assertMismatch(tag, mismatch);
}
