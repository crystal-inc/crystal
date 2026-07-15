import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { browser } from "@wdio/globals";
import { decode, type DecodedPng } from "fast-png";
import pixelmatch from "pixelmatch";

import type { E2ETarget } from "../core/target.js";

const MAX_MISMATCH_PERCENT = 0.5;
const SAFE_VISUAL_TAG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const e2eRoot = fileURLToPath(new URL("../..", import.meta.url));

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
): string {
  if (target.os !== "macos") {
    throw new Error(
      `Native Mac2 baseline requires the macOS target; received ${target.id}`,
    );
  }
  assertVisualTag(tag);
  return resolve(e2eRoot, "baselines", target.baselineKey, `${tag}.png`);
}

function decodePng(png: Buffer, label: string): DecodedPng {
  try {
    return decode(png);
  } catch (error: unknown) {
    throw new Error(`${label} is not a valid PNG`, { cause: error });
  }
}

function rgba8(image: DecodedPng, label: string): Uint8Array {
  if (image.depth !== 8) {
    throw new Error(
      `${label} must use 8-bit PNG channels; received depth ${image.depth}`,
    );
  }
  if (image.channels < 1 || image.channels > 4) {
    throw new Error(
      `${label} has unsupported PNG channel count ${image.channels}`,
    );
  }

  const pixelCount = image.width * image.height;
  if (image.data.length !== pixelCount * image.channels) {
    throw new Error(
      `${label} PNG payload length does not match its dimensions`,
    );
  }

  const rgba = new Uint8Array(pixelCount * 4);
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const source = pixel * image.channels;
    const destination = pixel * 4;
    const first = image.data[source];
    if (first === undefined) {
      throw new Error(`${label} PNG payload ended before pixel ${pixel}`);
    }

    if (image.channels <= 2) {
      rgba[destination] = first;
      rgba[destination + 1] = first;
      rgba[destination + 2] = first;
      rgba[destination + 3] =
        image.channels === 2 ? (image.data[source + 1] ?? 255) : 255;
    } else {
      rgba[destination] = first;
      rgba[destination + 1] = image.data[source + 1] ?? 0;
      rgba[destination + 2] = image.data[source + 2] ?? 0;
      rgba[destination + 3] =
        image.channels === 4 ? (image.data[source + 3] ?? 255) : 255;
    }
  }
  return rgba;
}

function comparePngs(actualPng: Buffer, baselinePng: Buffer): number {
  const actual = decodePng(actualPng, "Actual Mac2 canvas screenshot");
  const baseline = decodePng(baselinePng, "macos-metal visual baseline");
  if (actual.width !== baseline.width || actual.height !== baseline.height) {
    throw new Error(
      `Canvas visual dimensions differ: actual ${actual.width}x${actual.height}, baseline ${baseline.width}x${baseline.height}`,
    );
  }

  const differentPixels = pixelmatch(
    rgba8(actual, "Actual Mac2 canvas screenshot"),
    rgba8(baseline, "macos-metal visual baseline"),
    undefined,
    actual.width,
    actual.height,
    { includeAA: false, threshold: 0.1 },
  );
  return (differentPixels / (actual.width * actual.height)) * 100;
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
): Promise<void> {
  const baselinePath = nativeVisualBaselinePath(target, tag);
  const actualPng = Buffer.from(
    await browser.takeElementScreenshot(root.elementId),
    "base64",
  );

  if (process.argv.includes("--update-visual-baseline")) {
    await mkdir(dirname(baselinePath), { recursive: true });
    await writeFile(baselinePath, actualPng);
    return;
  }

  let baselinePng: Buffer;
  try {
    baselinePng = await readFile(baselinePath);
  } catch (error: unknown) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new Error(
        `Missing ${target.baselineKey} visual baseline at ${baselinePath}`,
        { cause: error },
      );
    }
    throw error;
  }
  assertMismatch(tag, comparePngs(actualPng, baselinePng));
}

export async function matchCanvasVisual(
  target: Readonly<E2ETarget>,
  root: WebdriverIO.Element,
  tag: string,
): Promise<void> {
  assertVisualTag(tag);
  if (target.id === "macos-metal") {
    await matchMac2CanvasVisual(target, root, tag);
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
