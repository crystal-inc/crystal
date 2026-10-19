import { browser, expect } from '@wdio/globals';

import {
  E2E_WORKSPACE_LAUNCHER_NAME,
  prepareScenarioLabel,
} from '../../../harness/core/lifecycle/scenario.ts';
import {
  readResetStatus,
  type E2EResetStatus,
} from '../../../harness/core/lifecycle/reset.ts';
import type { Point, Rect } from '../../../harness/core/input/input.ts';
import { createHarness, type Harness } from '../../../harness/index.ts';
import { expectedClickBoxSize } from './creation.contracts.ts';

interface ObservedPointerEvent {
  readonly type: 'pointerdown' | 'pointermove' | 'pointerup';
  readonly isTrusted: boolean;
  readonly pointerId: number;
  readonly buttons: number;
  readonly order: number;
  readonly captureRequested: boolean;
  readonly captureHeld: boolean;
}

interface PointerObservation {
  readonly events: readonly ObservedPointerEvent[];
  readonly captureReleased: boolean;
}

type NativePointerObservationWindow = Window & {
  __crystalNativePointerEvents?: ObservedPointerEvent[];
  __crystalNativePointerPointerId?: number;
};

let initialBootId: string | undefined;
let previousResetGeneration = -1;

async function clickTestControlByAriaLabel(name: string): Promise<void> {
  const matchCount = await browser.execute((accessibleName: string) => {
    const matches = Array.from(
      document.querySelectorAll<HTMLButtonElement>('button'),
    ).filter(
      (candidate) => candidate.getAttribute('aria-label') === accessibleName,
    );
    if (matches.length === 1) matches[0]?.click();
    return matches.length;
  }, name);
  if (matchCount !== 1) {
    throw new Error(
      `Expected one test control named ${JSON.stringify(name)}, found ${matchCount}`,
    );
  }
}

function pointAt(bounds: Rect, x: number, y: number): Point {
  return {
    x: Math.round(bounds.x + bounds.width * x),
    y: Math.round(bounds.y + bounds.height * y),
  };
}

async function installCanvasObservation(): Promise<void> {
  await browser.execute(() => {
    const candidates = Array.from(
      document.querySelectorAll<HTMLCanvasElement>('canvas'),
    );
    const canvas = candidates.find((candidate) => {
      const bounds = candidate.getBoundingClientRect();
      return bounds.width > 0 && bounds.height > 0;
    });
    if (canvas === undefined) {
      throw new Error(
        'Native pointer gate could not resolve the visible canvas',
      );
    }

    const observationWindow = window as NativePointerObservationWindow;
    observationWindow.__crystalNativePointerEvents = [];
    observationWindow.__crystalNativePointerPointerId = undefined;

    const observe = (event: PointerEvent): void => {
      let captureRequested = false;
      if (event.type === 'pointerdown') {
        captureRequested = true;
        canvas.setPointerCapture(event.pointerId);
        observationWindow.__crystalNativePointerPointerId = event.pointerId;
      }
      const events = observationWindow.__crystalNativePointerEvents;
      if (events === undefined) {
        throw new Error('Native pointer observation state disappeared');
      }
      events.push({
        type: event.type as ObservedPointerEvent['type'],
        isTrusted: event.isTrusted,
        pointerId: event.pointerId,
        buttons: event.buttons,
        order: events.length,
        captureRequested,
        captureHeld: canvas.hasPointerCapture(event.pointerId),
      });
    };

    canvas.addEventListener('pointerdown', observe);
    canvas.addEventListener('pointermove', observe);
    canvas.addEventListener('pointerup', observe);
  });
}

async function readCanvasObservation(): Promise<PointerObservation> {
  return browser.execute(() => {
    const observationWindow = window as NativePointerObservationWindow;
    const events = observationWindow.__crystalNativePointerEvents ?? [];
    const pointerId = observationWindow.__crystalNativePointerPointerId;
    const candidates = Array.from(
      document.querySelectorAll<HTMLCanvasElement>('canvas'),
    );
    const canvas = candidates.find((candidate) => {
      const bounds = candidate.getBoundingClientRect();
      return bounds.width > 0 && bounds.height > 0;
    });
    if (canvas === undefined) {
      throw new Error('Native pointer gate lost the visible canvas');
    }
    return {
      events,
      captureReleased:
        pointerId !== undefined && !canvas.hasPointerCapture(pointerId),
    };
  });
}

async function prepareEmptyScenario(harness: Harness): Promise<void> {
  let status: E2EResetStatus;
  if (initialBootId === undefined) {
    // Workspace setup deliberately uses the embedded driver's DOM click. The
    // native pointer path is the system under test and cannot bootstrap its
    // own acceptance gate.
    const workspaceLabel = E2E_WORKSPACE_LAUNCHER_NAME;
    await browser.waitUntil(
      () =>
        browser.execute(
          (label: string) =>
            Array.from(
              document.querySelectorAll<HTMLButtonElement>('button'),
            ).some(
              (candidate) =>
                candidate.getAttribute('aria-label') === label ||
                candidate.textContent?.trim() === label,
            ),
          workspaceLabel,
        ),
      {
        timeout: 30_000,
        interval: 250,
        timeoutMsg: `Missing workspace control ${JSON.stringify(workspaceLabel)}`,
      },
    );
    await browser.execute((label: string) => {
      const workspace = Array.from(
        document.querySelectorAll<HTMLButtonElement>('button'),
      ).find(
        (candidate) =>
          candidate.getAttribute('aria-label') === label ||
          candidate.textContent?.trim() === label,
      );
      if (workspace === undefined) {
        throw new Error(`Missing workspace control ${JSON.stringify(label)}`);
      }
      workspace.click();
    }, workspaceLabel);
    await browser.waitUntil(
      () =>
        browser.execute(
          () =>
            document.querySelector('[aria-label="Canvas renderer: Metal"]') !==
              null &&
            Array.from(document.querySelectorAll('canvas')).some(
              (candidate) => {
                const bounds = candidate.getBoundingClientRect();
                return bounds.width > 0 && bounds.height > 0;
              },
            ),
        ),
      {
        timeout: 30_000,
        interval: 250,
        timeoutMsg: 'Metal canvas did not become ready',
      },
    );

    const accessibilityControlName = 'Adapt canvas for screen readers';
    const hasAccessibilityControl = await browser.execute(
      (name: string) =>
        Array.from(document.querySelectorAll<HTMLLabelElement>('label')).some(
          (label) =>
            label.textContent?.trim() === name && label.control !== null,
        ),
      accessibilityControlName,
    );
    if (!hasAccessibilityControl) {
      const inspectorVisible = await browser.execute(() => {
        const inspector = document.querySelector<HTMLElement>(
          'aside[aria-label="Inspector"]',
        );
        if (inspector?.getAttribute('aria-hidden') !== 'false') return false;
        const bounds = inspector.getBoundingClientRect();
        const style = getComputedStyle(inspector);
        return (
          bounds.width > 0 &&
          bounds.height > 0 &&
          style.display !== 'none' &&
          style.visibility !== 'hidden'
        );
      });
      if (!inspectorVisible)
        await clickTestControlByAriaLabel('Show inspector');
      await browser.waitUntil(
        () =>
          browser.execute(() => {
            const inspector = document.querySelector<HTMLElement>(
              'aside[aria-label="Inspector"]',
            );
            if (inspector?.getAttribute('aria-hidden') !== 'false')
              return false;
            const bounds = inspector.getBoundingClientRect();
            const style = getComputedStyle(inspector);
            const preferences = Array.from(
              inspector.querySelectorAll<HTMLButtonElement>('button'),
            ).find(
              (candidate) => candidate.textContent?.trim() === 'Preferences',
            );
            const controlBounds = preferences?.getBoundingClientRect();
            return (
              bounds.width > 0 &&
              bounds.height > 0 &&
              style.display !== 'none' &&
              style.visibility !== 'hidden' &&
              controlBounds !== undefined &&
              controlBounds.width > 0 &&
              controlBounds.height > 0
            );
          }),
        {
          timeout: 10_000,
          interval: 100,
          timeoutMsg:
            'Visible inspector Preferences control did not materialize',
        },
      );
      await browser.execute(() => {
        const inspector = document.querySelector<HTMLElement>(
          'aside[aria-label="Inspector"][aria-hidden="false"]',
        );
        const preferences =
          inspector &&
          Array.from(
            inspector.querySelectorAll<HTMLButtonElement>('button'),
          ).find(
            (candidate) => candidate.textContent?.trim() === 'Preferences',
          );
        if (!preferences) {
          throw new Error('Missing visible inspector Preferences control');
        }
        preferences.click();
      });
    }
    await browser.waitUntil(
      () =>
        browser.execute(
          (name: string) =>
            Array.from(
              document.querySelectorAll<HTMLLabelElement>('label'),
            ).some(
              (label) =>
                label.textContent?.trim() === name && label.control !== null,
            ),
          accessibilityControlName,
        ),
      {
        timeout: 10_000,
        interval: 100,
        timeoutMsg: 'Canvas accessibility control did not materialize',
      },
    );
    await browser.execute((name: string) => {
      const label = Array.from(
        document.querySelectorAll<HTMLLabelElement>('label'),
      ).find((candidate) => candidate.textContent?.trim() === name);
      const control =
        label?.control instanceof HTMLInputElement ? label.control : null;
      if (control === null) {
        throw new Error('Canvas accessibility control disappeared');
      }
      if (!control.checked) control.click();
    }, accessibilityControlName);
    await browser.waitUntil(
      () =>
        browser.execute(
          () => document.querySelector('[aria-label="Canvas"]') !== null,
        ),
      {
        timeout: 10_000,
        interval: 100,
        timeoutMsg: 'Accessible canvas root did not materialize',
      },
    );
    status = await readResetStatus(harness.target, harness.automationProfile);
  } else {
    const previous = await readResetStatus(
      harness.target,
      harness.automationProfile,
    );
    await clickTestControlByAriaLabel(prepareScenarioLabel('empty'));
    status = previous;
    await browser.waitUntil(
      async () => {
        status = await readResetStatus(
          harness.target,
          harness.automationProfile,
        );
        if (
          status.state === 'failed' &&
          status.generation > previous.generation
        ) {
          throw new Error(
            `Embedded reset ${status.generation} failed: ${status.reason}`,
          );
        }
        return (
          status.state === 'ready' &&
          status.scenarioId === 'empty' &&
          status.generation > previous.generation
        );
      },
      {
        timeoutMsg: `Empty scenario reset did not advance past generation ${previous.generation}`,
      },
    );
  }

  if (initialBootId === undefined) {
    if (status.state !== 'idle' && status.state !== 'ready') {
      throw new Error(
        `Native pointer cold workspace requires idle or ready reset status, received ${status.state}`,
      );
    }
    initialBootId = status.bootId;
  } else {
    if (status.state !== 'ready') {
      throw new Error(
        `Native pointer cheap reset requires ready status, received ${status.state}`,
      );
    }
    expect(status.bootId).toBe(initialBootId);
    expect(status.generation).toBeGreaterThan(previousResetGeneration);
  }
  previousResetGeneration = status.generation;
}

function expectTrustedCapturedStream(
  observation: PointerObservation,
  expectedMotion: 'click' | 'drag',
): void {
  const events = observation.events;
  expect(events.length).toBeGreaterThanOrEqual(3);
  expect(events.map((event) => event.order)).toEqual(
    events.map((_, index) => index),
  );
  expect(events.every((event) => event.isTrusted)).toBe(true);

  const pointerIds = new Set(events.map((event) => event.pointerId));
  expect(pointerIds.size).toBe(1);
  const pointerId = events[0]?.pointerId;
  expect(pointerId).toBeDefined();
  expect(pointerId).not.toBe(0);

  const downIndex = events.findIndex((event) => event.type === 'pointerdown');
  const upIndex = events.findIndex((event) => event.type === 'pointerup');
  expect(downIndex).toBeGreaterThanOrEqual(0);
  expect(upIndex).toBeGreaterThan(downIndex);

  const down = events[downIndex];
  const up = events[upIndex];
  expect(down?.buttons).toBe(1);
  expect(down?.captureRequested).toBe(true);
  expect(down?.captureHeld).toBe(true);
  expect(up?.buttons).toBe(0);

  const capturedMoves = events.filter(
    (event, index) =>
      index > downIndex && index < upIndex && event.type === 'pointermove',
  );
  if (expectedMotion === 'drag') {
    expect(capturedMoves.length).toBeGreaterThan(0);
    expect(capturedMoves.every((event) => event.buttons === 1)).toBe(true);
    expect(capturedMoves.every((event) => event.captureHeld)).toBe(true);
  }
  expect(observation.captureReleased).toBe(true);
}

async function expectSingleSelectedNode(harness: Harness): Promise<void> {
  expect(await harness.editor.selectedNames()).toHaveLength(1);
}

async function numericProperty(
  harness: Harness,
  name: string,
): Promise<number> {
  const value = Number(await (await harness.editor.property(name)).value());
  expect(Number.isFinite(value)).toBe(true);
  return value;
}

describe('macOS embedded native pointer acceptance gate', () => {
  it('creates one rectangle by trusted captured native click', async () => {
    const harness = createHarness();
    await prepareEmptyScenario(harness);

    const application = await browser.getWindowRect();
    const canvas = await harness.editor.canvas.bounds();
    const click = pointAt(canvas, 0.45, 0.45);
    await installCanvasObservation();

    await harness.editor.selectTool('rectangle');
    await harness.editor.clickCanvas(click);

    const observation = await readCanvasObservation();
    expectTrustedCapturedStream(observation, 'click');

    await expectSingleSelectedNode(harness);
    const expectedSize = expectedClickBoxSize(
      {
        width: application.width,
        height: application.height,
      },
      1,
      { width: 100, height: 100 },
    );
    expect(await numericProperty(harness, 'Width')).toBe(expectedSize.width);
    expect(await numericProperty(harness, 'Height')).toBe(expectedSize.height);
  });

  it('cheap-resets the same boot and creates one rectangle by trusted captured native drag', async () => {
    const harness = createHarness();
    if (initialBootId === undefined) {
      throw new Error('The independent click gate did not establish a boot id');
    }
    await prepareEmptyScenario(harness);

    const canvas = await harness.editor.canvas.bounds();
    const from = pointAt(canvas, 0.35, 0.35);
    const to = pointAt(canvas, 0.55, 0.5);
    await installCanvasObservation();

    await harness.editor.selectTool('rectangle');
    await harness.editor.dragCanvas(from, to);

    const observation = await readCanvasObservation();
    expectTrustedCapturedStream(observation, 'drag');

    await expectSingleSelectedNode(harness);
    expect(await numericProperty(harness, 'Width')).toBeCloseTo(
      to.x - from.x,
      5,
    );
    expect(await numericProperty(harness, 'Height')).toBeCloseTo(
      to.y - from.y,
      5,
    );
  });
});
