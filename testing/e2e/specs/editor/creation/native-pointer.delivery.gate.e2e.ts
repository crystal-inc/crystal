import { browser, expect } from '@wdio/globals';
import {
  SKIP_ONBOARDING_CONTROL,
  skipPendingAccountOnboarding,
} from '../../../harness/core/lifecycle/onboarding.ts';

import {
  E2E_WORKSPACE_LAUNCHER_NAME,
  prepareScenarioLabel,
} from '../../../harness/core/lifecycle/scenario.ts';
import { pointInBounds, type Rect } from '../../../harness/core/input/input.ts';
import { createHarness } from '../../../harness/index.ts';

interface ObservedPointerEvent {
  readonly type: 'click' | 'pointerdown' | 'pointermove' | 'pointerup';
  readonly isTrusted: boolean;
  readonly buttons: number;
  readonly shiftKey: boolean;
  readonly pointerId: number | null;
  readonly targetTagName: string | null;
  readonly targetControlName: string | null;
}

interface ObservedKeyboardEvent {
  readonly type: 'keydown' | 'keyup';
  readonly key: string;
  readonly code: string;
  readonly isTrusted: boolean;
  readonly repeat: boolean;
}

interface ObservedClipboardEvent {
  readonly type: 'copy' | 'cut' | 'paste';
  readonly isTrusted: boolean;
}

interface ObservedWheelEvent {
  readonly isTrusted: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly clientX: number;
  readonly clientY: number;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly deltaMode: number;
  readonly canvasView: string | null;
}

type NativePointerObservationWindow = Window & {
  __crystalNativeDeliveryEvents?: ObservedPointerEvent[];
  __crystalNativeDeliveryWheelEvents?: ObservedWheelEvent[];
  __crystalNativeDeliveryKeyEvents?: ObservedKeyboardEvent[];
  __crystalNativeDeliveryClipboardEvents?: ObservedClipboardEvent[];
  __crystalNativeDeliveryProbeInstalled?: boolean;
};

async function prepareScenarioAndInstallProbe(): Promise<Rect> {
  const coldLabel = E2E_WORKSPACE_LAUNCHER_NAME;
  const resetLabel = prepareScenarioLabel('empty');
  await browser.waitUntil(
    async () =>
      await browser.execute(
        (candidateLabels: readonly string[], skipOnboardingLabel: string) => {
          const mountedLabels = new Set(
            Array.from(
              document.querySelectorAll<HTMLElement>('button'),
            ).flatMap((candidate) => [
              candidate.getAttribute('aria-label'),
              candidate.textContent?.trim() ?? null,
            ]),
          );
          return (
            mountedLabels.has(skipOnboardingLabel) ||
            candidateLabels.some((label) => mountedLabels.has(label))
          );
        },
        [resetLabel, coldLabel],
        SKIP_ONBOARDING_CONTROL,
      ),
    {
      timeout: 30_000,
      interval: 250,
      timeoutMsg: `Missing scenario lifecycle controls ${JSON.stringify([resetLabel, coldLabel])}`,
    },
  );
  if (
    await browser.execute(
      (skipOnboardingLabel: string) =>
        Array.from(document.querySelectorAll('button')).some(
          (button) => button.textContent?.trim() === skipOnboardingLabel,
        ),
      SKIP_ONBOARDING_CONTROL,
    )
  ) {
    const harness = createHarness();
    await skipPendingAccountOnboarding(
      harness.target,
      harness.automationProfile,
      harness.input,
    );
  }
  await browser.execute(
    (candidateLabels: readonly string[]) => {
      const controls = Array.from(
        document.querySelectorAll<HTMLButtonElement>('button'),
      );
      const control = candidateLabels
        .map((label) =>
          controls.find(
            (candidate) =>
              candidate.getAttribute('aria-label') === label ||
              candidate.textContent?.trim() === label,
          ),
        )
        .find((candidate) => candidate !== undefined);
      if (control === undefined) {
        throw new Error(
          `Missing scenario lifecycle controls ${JSON.stringify(candidateLabels)}`,
        );
      }
      control.click();
    },
    [resetLabel, coldLabel],
  );

  let bounds: Rect | null | undefined;
  await browser.waitUntil(
    async () => {
      bounds = await browser.execute(() => {
        const canvas = Array.from(
          document.querySelectorAll<HTMLCanvasElement>('canvas'),
        ).find((candidate) => {
          const rect = candidate.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        if (canvas === undefined) return null;
        const rect = canvas.getBoundingClientRect();
        const observationWindow = window as NativePointerObservationWindow;
        observationWindow.__crystalNativeDeliveryEvents = [];
        observationWindow.__crystalNativeDeliveryWheelEvents = [];
        observationWindow.__crystalNativeDeliveryKeyEvents = [];
        observationWindow.__crystalNativeDeliveryClipboardEvents = [];
        if (observationWindow.__crystalNativeDeliveryProbeInstalled !== true) {
          const observe = (event: MouseEvent): void => {
            const target =
              event.target instanceof Element ? event.target : null;
            observationWindow.__crystalNativeDeliveryEvents?.push({
              type: event.type as ObservedPointerEvent['type'],
              isTrusted: event.isTrusted,
              buttons: event.buttons,
              shiftKey: event.shiftKey,
              pointerId: event instanceof PointerEvent ? event.pointerId : null,
              targetTagName: target?.tagName.toLowerCase() ?? null,
              targetControlName:
                target
                  ?.closest("button,[role='button']")
                  ?.getAttribute('aria-label') ?? null,
            });
          };
          document.addEventListener(
            'wheel',
            (event: WheelEvent) => {
              observationWindow.__crystalNativeDeliveryWheelEvents?.push({
                isTrusted: event.isTrusted,
                ctrlKey: event.ctrlKey,
                shiftKey: event.shiftKey,
                altKey: event.altKey,
                metaKey: event.metaKey,
                clientX: event.clientX,
                clientY: event.clientY,
                deltaX: event.deltaX,
                deltaY: event.deltaY,
                deltaMode: event.deltaMode,
                canvasView:
                  event.target instanceof Element
                    ? (event.target.closest<HTMLElement>('[data-canvas-view]')
                        ?.dataset.canvasView ?? null)
                    : null,
              });
            },
            { capture: true, passive: true },
          );
          document.addEventListener('pointerdown', observe, true);
          document.addEventListener('pointermove', observe, true);
          document.addEventListener('pointerup', observe, true);
          document.addEventListener('click', observe, true);
          const observeKey = (event: KeyboardEvent): void => {
            observationWindow.__crystalNativeDeliveryKeyEvents?.push({
              type: event.type as ObservedKeyboardEvent['type'],
              key: event.key,
              code: event.code,
              isTrusted: event.isTrusted,
              repeat: event.repeat,
            });
          };
          document.addEventListener('keydown', observeKey, true);
          document.addEventListener('keyup', observeKey, true);
          const observeClipboard = (event: ClipboardEvent): void => {
            observationWindow.__crystalNativeDeliveryClipboardEvents?.push({
              type: event.type as ObservedClipboardEvent['type'],
              isTrusted: event.isTrusted,
            });
          };
          document.addEventListener('copy', observeClipboard, true);
          document.addEventListener('cut', observeClipboard, true);
          document.addEventListener('paste', observeClipboard, true);
          observationWindow.__crystalNativeDeliveryProbeInstalled = true;
        }
        return {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        };
      });
      return bounds !== undefined && bounds !== null;
    },
    {
      timeout: 30_000,
      interval: 250,
      timeoutMsg: 'Native delivery gate did not materialize a visible canvas',
    },
  );
  if (bounds === undefined || bounds === null) {
    throw new Error('Native delivery gate lost the visible canvas bounds');
  }

  return bounds;
}

describe('macOS embedded native pointer delivery gate', () => {
  it('delivers a trusted primary pointer stream to WKWebView', async () => {
    const harness = createHarness();
    const canvas = await prepareScenarioAndInstallProbe();

    await harness.input.clickBounds(canvas);

    const events = await browser.execute(
      () =>
        (window as NativePointerObservationWindow)
          .__crystalNativeDeliveryEvents ?? [],
    );
    expect(events.map((event) => event.type)).toEqual([
      'pointermove',
      'pointerdown',
      'pointerup',
      'click',
    ]);
    expect(events.every((event) => event.isTrusted)).toBe(true);
    expect(events.map((event) => event.buttons)).toEqual([0, 1, 0, 0]);
    expect(
      new Set(
        events
          .map((event) => event.pointerId)
          .filter((pointerId) => pointerId !== null),
      ).size,
    ).toBe(1);
  });

  it('delivers trusted pixel wheels with Control held only for its own tick', async () => {
    const harness = createHarness();
    const canvas = await prepareScenarioAndInstallProbe();
    await harness.editor.setPanels('closed');
    await harness.input.wheel(canvas, {
      deltaX: 60,
      deltaY: -80,
      whileHolding: ['Control'],
    });
    await harness.input.wheel(canvas, { deltaX: -40, deltaY: 30 });
    const point = pointInBounds(canvas);
    const events = await browser.execute(
      () =>
        (window as NativePointerObservationWindow)
          .__crystalNativeDeliveryWheelEvents ?? [],
    );
    expect(events).toEqual([
      {
        isTrusted: true,
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        metaKey: false,
        clientX: point.x,
        clientY: point.y,
        deltaX: 60,
        deltaY: -80,
        deltaMode: 0,
        canvasView: 'main-canvas',
      },
      {
        isTrusted: true,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        metaKey: false,
        clientX: point.x,
        clientY: point.y,
        deltaX: -40,
        deltaY: 30,
        deltaMode: 0,
        canvasView: 'main-canvas',
      },
    ]);
  });

  it('delivers a trusted click to the shapes toolbar control', async () => {
    const harness = createHarness();
    await prepareScenarioAndInstallProbe();
    const shapesMenuBounds = await browser.execute(() => {
      const control = document.querySelector<HTMLElement>(
        '[aria-label="Shapes menu"]',
      );
      if (control === null) {
        throw new Error('Native delivery gate could not resolve Shapes menu');
      }
      const rect = control.getBoundingClientRect();
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      };
    });

    await harness.input.clickBounds(shapesMenuBounds);

    const result = await browser.execute(() => ({
      events:
        (window as NativePointerObservationWindow)
          .__crystalNativeDeliveryEvents ?? [],
      popupPresent:
        document.querySelector('[aria-label="Shapes options"]') !== null,
    }));
    const controlEvents = result.events.filter(
      (event) => event.targetControlName === 'Shapes menu',
    );
    expect(controlEvents.map((event) => event.type)).toEqual([
      'pointermove',
      'pointerdown',
      'pointerup',
      'click',
    ]);
    expect(controlEvents.every((event) => event.isTrusted)).toBe(true);
    expect(
      controlEvents.map((event) => ({
        tagName: event.targetTagName,
        controlName: event.targetControlName,
      })),
    ).toEqual([
      { tagName: 'svg', controlName: 'Shapes menu' },
      { tagName: 'svg', controlName: 'Shapes menu' },
      { tagName: 'svg', controlName: 'Shapes menu' },
      { tagName: 'svg', controlName: 'Shapes menu' },
    ]);
    expect(result.popupPresent).toBe(true);
  });

  it('delivers trusted captured drag events while Shift is held', async () => {
    const harness = createHarness();
    const canvas = await prepareScenarioAndInstallProbe();

    await harness.input.dragBounds({
      bounds: canvas,
      from: { x: 0.35, y: 0.35 },
      to: { x: 0.55, y: 0.5 },
      whileHolding: ['Shift'],
    });

    const events = await browser.execute(
      () =>
        (window as NativePointerObservationWindow)
          .__crystalNativeDeliveryEvents ?? [],
    );
    const downIndex = events.findIndex((event) => event.type === 'pointerdown');
    const upIndex = events.findIndex((event) => event.type === 'pointerup');
    const dragMoves = events.filter(
      (event, index) =>
        index > downIndex && index < upIndex && event.type === 'pointermove',
    );
    expect(downIndex).toBeGreaterThanOrEqual(0);
    expect(upIndex).toBeGreaterThan(downIndex);
    expect(dragMoves.length).toBeGreaterThan(0);
    expect(events.every((event) => event.isTrusted)).toBe(true);
    expect(
      events.slice(downIndex, upIndex + 1).every((event) => event.shiftKey),
    ).toBe(true);
    expect(dragMoves.every((event) => event.buttons === 1)).toBe(true);
  });

  it('delivers trusted Escape while a native pointer drag is held', async () => {
    const harness = createHarness();
    const canvas = await prepareScenarioAndInstallProbe();

    await harness.input.dragBoundsAndCancel(canvas, {
      by: { x: 80, y: 80 },
    });

    const events = await browser.execute(
      () =>
        (window as NativePointerObservationWindow)
          .__crystalNativeDeliveryKeyEvents ?? [],
    );
    expect(events).toEqual([
      {
        type: 'keydown',
        key: 'Escape',
        code: 'Escape',
        isTrusted: true,
        repeat: false,
      },
      {
        type: 'keyup',
        key: 'Escape',
        code: 'Escape',
        isTrusted: true,
        repeat: false,
      },
    ]);
  });

  it('delivers trusted native clipboard events for clipboard chords', async () => {
    const harness = createHarness();
    await prepareScenarioAndInstallProbe();

    await harness.input.keyboard.press('Meta+c');
    await harness.input.keyboard.press('Meta+x');
    await harness.input.keyboard.press('Meta+v');

    const events = await browser.execute(
      () =>
        (window as NativePointerObservationWindow)
          .__crystalNativeDeliveryClipboardEvents ?? [],
    );
    expect(events).toEqual([
      { type: 'copy', isTrusted: true },
      { type: 'cut', isTrusted: true },
      { type: 'paste', isTrusted: true },
    ]);
  });
});
