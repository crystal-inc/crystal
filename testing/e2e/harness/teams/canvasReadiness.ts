import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { browser } from '@wdio/globals';
import { NATIVE_E2E_APP_BUNDLE_PATH } from '../../config/nativeE2EArtifact.ts';
import { createHarness } from '../index.ts';
import { TEAMS_TIMEOUT } from './constants.ts';

type Point = Readonly<{ x: number; y: number }>;
type CanvasDriver = WebdriverIO.Browser;

/** Bounded public UI state only: no document content, account data, or credentials. */
export async function readTeamsCanvasReadiness(
  driver: CanvasDriver,
  points: readonly Point[] = [],
) {
  return driver.execute((targets: readonly Point[]) => {
    const notices = Array.from(
      document.querySelectorAll('[role="status"]'),
    ).map((element) => element.textContent ?? '');
    const canvas = document.querySelector('canvas');
    const rect = canvas?.getBoundingClientRect();
    const label = document
      .querySelector('output[aria-label^="Canvas renderer:"]')
      ?.getAttribute('aria-label');
    return {
      renderer:
        label === 'Canvas renderer: Metal'
          ? 'Metal'
          : label === 'Canvas renderer: WASM'
            ? 'WASM'
            : 'missing',
      connecting: notices.some((notice) =>
        /Connecting to verify this file/.test(notice),
      ),
      paused: notices.some((notice) => /Editing is paused/.test(notice)),
      viewOnly: notices.some((notice) => /View only/.test(notice)),
      focused: document.hasFocus(),
      focusedTag: document.activeElement?.tagName ?? null,
      shapesPressed:
        document
          .querySelector('[aria-label="Shapes"]')
          ?.getAttribute('aria-pressed') === 'true',
      shapesOptionsOpen: !!document.querySelector(
        '[aria-label="Shapes options"]',
      ),
      bounds: rect
        ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        : null,
      canvasHits: targets.map(
        (point) =>
          canvas !== null &&
          document.elementFromPoint(point.x, point.y) === canvas,
      ),
    };
  }, points);
}

/** Authoring requires hosted edit readiness; focusing also supports intentional read-only gestures. */
export async function waitForTeamsCanvasReady(
  driver: CanvasDriver,
  options: {
    renderer: 'Metal' | 'WASM';
    points?: readonly Point[];
    timeout?: number;
    requireEditAuthority?: boolean;
  },
): Promise<void> {
  await driver.waitUntil(
    async () => {
      const state = await readTeamsCanvasReadiness(driver, options.points);
      return (
        state.renderer === options.renderer &&
        (options.requireEditAuthority === false ||
          (!state.connecting && !state.paused && !state.viewOnly)) &&
        state.bounds !== null &&
        state.bounds.width > 0 &&
        state.bounds.height > 0 &&
        (options.points === undefined ||
          (state.focused && state.canvasHits.every(Boolean)))
      );
    },
    {
      timeout: options.timeout ?? TEAMS_TIMEOUT,
      timeoutMsg:
        options.points === undefined
          ? 'Hosted edit authority and renderer must be ready before physical authoring'
          : 'Physical authoring must own focus and hit the exposed product canvas',
    },
  );
}

export async function focusNativeCanvas(point: Point): Promise<void> {
  // OS activation belongs to this explicit focus boundary, never a held pointer continuation.
  await promisify(execFile)(
    '/usr/bin/open',
    ['-a', NATIVE_E2E_APP_BUNDLE_PATH],
    { timeout: 10_000 },
  );
  await createHarness().input.movePointerTo({
    x: point.x - 1,
    y: point.y - 1,
    width: 2,
    height: 2,
  });
  await waitForTeamsCanvasReady(browser, {
    renderer: 'Metal',
    points: [point],
    requireEditAuthority: false,
  });
}
