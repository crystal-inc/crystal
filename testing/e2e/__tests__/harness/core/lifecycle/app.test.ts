import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import { createApp } from '../../../../harness/core/lifecycle/app.ts';
import { selectorForAccessibleName } from '../../../../harness/core/accessibility/element.ts';
import { isAccessibleNameQuery } from '../accessibility/_fakeAccessibility.ts';
import { configureExecution } from '../../../../harness/core/runtime/execution.ts';
import {
  configureAutomationProfile,
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
  type AutomationProfile,
} from '../../../../harness/core/runtime/automationProfile.ts';
import {
  beginTestFile,
  endTestFile,
} from '../../../../harness/core/runtime/testFile.ts';
import { createInput } from '../../../../harness/core/input/input.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
  setActiveTarget,
  type E2ETarget,
} from '../../../../harness/core/runtime/target.ts';
import { createHarness } from '../../../../harness/index.ts';
import { testExecution } from '../../../support/executionTestUtils.ts';
import {
  NATIVE_POINTER_PROTOCOL_VERSION,
  type NativePerformSuccess,
  type NativePointerProgramRequest,
} from '../../../../services/nativeRuntime/pointerProtocol.ts';
import { isPointerAimQuestion, unobstructedAim } from '../input/_fakeInput.ts';

interface FakeElement {
  readonly name: string;
  readonly elementId: string;
  scrollIntoView(options: unknown): Promise<void>;
  waitForStable(options: unknown): Promise<void>;
  execute?(script: unknown): Promise<string>;
  getAttribute?(name: string): Promise<string | null>;
  getProperty?(name: string): Promise<unknown>;
  isSelected?(): Promise<boolean>;
  isEnabled(): Promise<boolean>;
  matches(selector: string): boolean;
  closest(selector: string): null;
  click(): void;
  $$(selector: string): Promise<readonly FakeElement[]>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function installScenarioBrowser(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  options: Readonly<{
    initialAccessibilityEnabled?: boolean;
    initialScreen?: 'picker' | 'editor';
    cheapResetFails?: boolean;
    recoveredScreen?: 'picker' | 'editor';
  }> = {},
) {
  let screen: 'picker' | 'editor' = options.initialScreen ?? 'picker';
  let windowHandleReads = 0;
  let accessibilityEnabled = options.initialAccessibilityEnabled ?? false;
  let resetGeneration = screen === 'editor' ? 1 : 0;
  let resetState: 'idle' | 'ready' | 'failed' =
    screen === 'editor' ? 'ready' : 'idle';
  let resetViewport = { x: 0, y: 0, scale: 1 };
  let resetSessionStorage: 'clear' | 'preserve' = 'clear';
  let pendingSessionStorage: 'clear' | 'preserve' = 'clear';
  let resetScenario:
    | 'empty'
    | 'text-properties'
    | 'component-instance-property-overrides' = 'empty';
  let pendingScenario:
    | 'empty'
    | 'text-properties'
    | 'component-instance-property-overrides' = 'empty';
  let pendingViewport = resetViewport;
  let remainingCheapResetFailures = options.cheapResetFails === true ? 1 : 0;
  let pointerX = -1;
  const urls: string[] = [];
  const relaunches: string[] = [];
  const clicked: string[] = [];
  const selectors: string[] = [];
  const visualCalls: string[] = [];
  const resetStatusReads: string[] = [];
  const viewportWrites: Array<{ x: number; y: number; scale: number }> = [];
  const rects = new Map<
    string,
    { x: number; y: number; width: number; height: number }
  >();

  const element = (
    name: string,
    x: number,
    selected?: () => boolean,
  ): FakeElement => {
    // Mac2 activation is viewport-aware: a control sits INSIDE the app
    // window, so it needs no scroll before the click.
    rects.set(name, { x, y: 400, width: 100, height: 20 });
    return {
      name,
      elementId: name,
      async isEnabled() {
        return true;
      },
      matches() {
        return false;
      },
      closest() {
        return null;
      },
      click() {
        performClickAt(x + 50);
      },
      async scrollIntoView() {},
      async waitForStable() {},
      async execute(_script: unknown, question?: unknown) {
        if (isPointerAimQuestion(question))
          return unobstructedAim(rects.get(name)!);
        return JSON.stringify(rects.get(name));
      },
      async $$() {
        return [];
      },
      ...(selected === undefined
        ? {}
        : {
            async isSelected() {
              return selected();
            },
          }),
    };
  };

  const storageButton = element('storage', 1100);
  const storageStatus = element('storage-status', 1200);
  Object.assign(storageStatus, {
    async getAttribute(name: string) {
      return name === 'value'
        ? JSON.stringify({
            state: 'ready',
            indexedDbDatabases: 3,
            cacheStorageEntries: 0,
          })
        : null;
    },
  });
  const workspaceButton = element('workspace', 0);
  const diagnostic = element('diagnostic', 300);
  const resetStatus = element('reset-status', 600);
  Object.assign(resetStatus, {
    async getAttribute(name: string) {
      resetStatusReads.push(name);
      if (name !== 'value') return null;
      if (resetState === 'idle') {
        return JSON.stringify({
          state: 'idle',
          generation: 0,
          bootId: 'boot-1',
          engineId: null,
        });
      }
      if (resetState === 'failed') {
        return JSON.stringify({
          state: 'failed',
          scenarioId: resetScenario,
          viewport: resetViewport,
          sessionStorage: resetSessionStorage,
          generation: resetGeneration,
          bootId: 'boot-1',
          engineId: 'engine-1',
          reason: 'simulated reset failure',
          timings: {},
        });
      }
      return JSON.stringify({
        state: 'ready',
        scenarioId: resetScenario,
        viewport: resetViewport,
        sessionStorage: resetSessionStorage,
        generation: resetGeneration,
        bootId: 'boot-1',
        engineId: 'engine-1',
        timings: {},
      });
    },
  });
  const viewportInput = element('viewport-input', 800);
  Object.assign(viewportInput, {
    async setValue(value: string) {
      const parsed = JSON.parse(value) as {
        x: number;
        y: number;
        scale: number;
      };
      pendingViewport = { ...parsed };
      viewportWrites.push({ ...parsed });
    },
  });
  const focusViewportInput = element('focus-viewport-input', 900);
  const resetControl = element('reset-control', 700);
  const canvasBase = element('canvas', 400);
  const canvas: FakeElement = {
    ...canvasBase,
    async $$(selector: string) {
      selectors.push(selector);
      return [];
    },
  };

  const expectedDiagnostic =
    target.renderer === 'wasm'
      ? 'Canvas renderer: WASM'
      : 'Canvas renderer: Metal';

  function matches(name: string): readonly FakeElement[] {
    if (name === 'Clear E2E application storage' && screen === 'picker')
      return [storageButton];
    if (name === 'E2E application storage reset status' && screen === 'picker')
      return [storageStatus];
    if (name === 'Open E2E workspace' && screen === 'picker')
      return [workspaceButton];
    if (screen !== 'editor') return [];
    if (name === expectedDiagnostic) return [diagnostic];
    if (name === 'E2E reset status') return [resetStatus];
    if (name === 'E2E viewport precondition') return [viewportInput];
    if (name === 'Focus E2E viewport precondition') return [focusViewportInput];
    if (name === 'Prepare E2E scenario: empty') {
      pendingScenario = 'empty';
      pendingSessionStorage = 'clear';
      return [resetControl];
    }
    if (name === 'Prepare E2E scenario: text-properties') {
      pendingScenario = 'text-properties';
      pendingSessionStorage = 'clear';
      return [resetControl];
    }
    if (
      name === 'Prepare E2E scenario: component-instance-property-overrides'
    ) {
      pendingScenario = 'component-instance-property-overrides';
      pendingSessionStorage = 'clear';
      return [resetControl];
    }
    if (
      name ===
      'Prepare E2E scenario preserving session storage: text-properties'
    ) {
      pendingSessionStorage = 'preserve';
      pendingScenario = 'text-properties';
      return [resetControl];
    }
    if (name === 'Canvas' && accessibilityEnabled) return [canvas];
    return [];
  }

  const names = [
    'Clear E2E application storage',
    'E2E application storage reset status',
    'Open E2E workspace',
    'Canvas renderer: WASM',
    'Canvas renderer: Metal',
    'Canvas',
    'E2E reset status',
    'E2E viewport precondition',
    'Focus E2E viewport precondition',
    'Prepare E2E scenario: empty',
    'Prepare E2E scenario: text-properties',
    'Prepare E2E scenario: component-instance-property-overrides',
    'Prepare E2E scenario preserving session storage: text-properties',
  ];
  const selectorToName = new Map(
    names.map((name) => [
      selectorForAccessibleName(target, automationProfile, name),
      name,
    ]),
  );
  selectorToName.set(
    '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"]',
    'Canvas',
  );

  // Resolve the click the way a real one lands: by which control's rect the
  // point falls inside. Targets differ per transport — web clicks a rect's
  // center, Mac2 a quarter inset — so matching an exact coordinate would pin the
  // fake to one transport's arithmetic instead of to the control that was hit.
  function controlAt(x: number): string | undefined {
    for (const [name, rect] of rects) {
      if (x >= rect.x && x < rect.x + rect.width) return name;
    }
    return undefined;
  }

  function performClickAt(x: number): void {
    const control = controlAt(x);
    if (control === 'storage') {
      clicked.push('storage');
    } else if (control === 'workspace') {
      clicked.push('workspace');
      screen = 'editor';
    } else if (control === 'reset-control') {
      clicked.push('reset');
      resetGeneration += 1;
      const resetFails = remainingCheapResetFailures > 0;
      remainingCheapResetFailures -= Number(resetFails);
      resetState = resetFails ? 'failed' : 'ready';
      resetViewport = { ...pendingViewport };
      resetSessionStorage = pendingSessionStorage;
      resetScenario = pendingScenario;
      if (!resetFails) accessibilityEnabled = true;
    }
  }

  const action = {
    move(parameters: { x: number }) {
      pointerX = parameters.x;
      return this;
    },
    down() {
      return this;
    },
    pause() {
      return this;
    },
    up() {
      return this;
    },
    async perform() {
      performClickAt(pointerX);
    },
  };

  _setGlobal(
    'browser',
    {
      isBidi: target.host === 'web',
      async url(value: string) {
        urls.push(value);
        if (value === '/') screen = 'picker';
      },
      async getUrl() {
        return 'http://localhost:5173/';
      },
      async getWindowHandle() {
        return 'window-1';
      },
      async getWindowHandles() {
        windowHandleReads += 1;
        return windowHandleReads % 2 === 1
          ? ['window-1']
          : ['window-1', `window-${windowHandleReads}`];
      },
      async newWindow() {
        screen = 'picker';
        resetState = 'idle';
        resetGeneration = 0;
        accessibilityEnabled = false;
      },
      async switchToWindow() {},
      async closeWindow() {},
      async reloadSession() {
        relaunches.push('reloadSession');
        screen = options.recoveredScreen ?? 'picker';
        accessibilityEnabled = false;
        resetGeneration = screen === 'editor' ? 1 : 0;
        resetState = screen === 'editor' ? 'ready' : 'idle';
      },
      async browsingContextGetTree() {
        return { contexts: [{ context: 'fixture-context' }] };
      },
      async inputPerformActions(parameters: {
        actions: readonly {
          actions: readonly { type: string; x?: number }[];
        }[];
      }) {
        const x = parameters.actions[0]?.actions.find(
          (step) => step.type === 'pointerMove',
        )?.x;
        if (x !== undefined) performClickAt(x);
      },
      async inputReleaseActions() {},
      // Mac2 activates a control with a COORDINATE W3C pointer program, not an
      // element-targeted `macos: click` — the same shape the BiDi fake above
      // decodes, delivered through the W3C command set.
      async performActions(
        sources: readonly {
          actions: readonly { type: string; x?: number }[];
        }[],
      ) {
        const x = sources[0]?.actions.find(
          (step) => step.type === 'pointerMove',
        )?.x;
        if (x !== undefined) performClickAt(x);
      },
      async releaseActions() {},
      async crystalActivateMainWindow() {},
      async crystalReleaseNativePointer() {
        return {
          status: 'success',
          protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
          command: 'release_all',
          executedEventCount: 0,
          elapsedDurationMs: 0,
          finalPointerState: {
            position: null,
            pressedButtons: [],
            pressedModifiers: [],
            pressedKeys: [],
          },
        } as const;
      },
      async crystalPerformNativePointer(
        request: NativePointerProgramRequest,
      ): Promise<NativePerformSuccess> {
        const move = request.ticks
          .flatMap((tick) => tick.actions)
          .findLast((step) => step.type === 'pointerMove');
        if (move !== undefined) performClickAt(move.x);
        return {
          status: 'success',
          protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
          command: 'perform',
          programId: request.programId,
          executedEventCount: request.ticks.reduce(
            (count, tick) => count + tick.actions.length,
            0,
          ),
          elapsedDurationMs: request.ticks.reduce(
            (duration, tick) => duration + tick.durationMs,
            0,
          ),
          finalPointerState: {
            position: move === undefined ? null : { x: move.x, y: move.y },
            pressedButtons: [],
            pressedModifiers: [],
            pressedKeys: [],
          },
          nativeDispatchLog: [],
        };
      },
      async crystalActivateAccessibleControl(request: {
        readonly controlName: string;
        readonly textInput: Readonly<{
          name: string;
          value: string;
        }> | null;
      }) {
        const expectedControlName =
          pendingSessionStorage === 'preserve'
            ? 'Prepare E2E scenario preserving session storage: text-properties'
            : `Prepare E2E scenario: ${pendingScenario}`;
        assert.equal(request.controlName, expectedControlName);
        if (request.textInput !== null) {
          assert.equal(request.textInput.name, 'E2E viewport precondition');
          const parsed = JSON.parse(request.textInput.value) as {
            x: number;
            y: number;
            scale: number;
          };
          pendingViewport = { ...parsed };
          viewportWrites.push({ ...parsed });
        }
        performClickAt(750);
        return {
          status: 'success',
          protocolVersion: 1,
          command: 'activate_accessible_control',
        } as const;
      },
      async $$(selector: string) {
        selectors.push(selector);
        const name = selectorToName.get(selector);
        return name === undefined ? [] : matches(name);
      },
      async getWindowRect() {
        return { x: 0, y: 0, width: 1440, height: 900 };
      },
      async getElementRect(elementId: string) {
        const rect = rects.get(elementId);
        if (rect === undefined)
          throw new Error(`Unknown fake element ${elementId}`);
        return rect;
      },
      action(type: string) {
        assert.equal(type, 'pointer');
        return action;
      },
      async execute(
        script: string | ((accessibleName: string) => string),
        ...commandArguments: readonly unknown[]
      ) {
        const firstArgument = commandArguments[0];
        if (typeof script === 'function') {
          // Bringing a control into view asks the DOCUMENT to scroll it rather
          // than firing a wheel at it (see `scrollControlIntoView`), so it
          // arrives here as a function over (node, block). It is a precondition
          // for the click that follows, not one of the commands this fake is
          // about, and it can carry ANY control — so it is recognised by the
          // block it names and answered before the command branches below.
          const lastArgument = commandArguments[commandArguments.length - 1];
          if (lastArgument === 'nearest' || lastArgument === 'center') {
            return undefined;
          }
          if (typeof firstArgument === 'string') {
            assert.equal(firstArgument, 'E2E reset status');
            return await resetStatus.getAttribute?.('value');
          }
          if (
            commandArguments.length === 1 &&
            isRecord(firstArgument) &&
            typeof firstArgument.matches === 'function'
          ) {
            return Reflect.apply(script, undefined, [firstArgument]);
          }
          assert.equal(isRecord(firstArgument), true);
          if (
            isRecord(firstArgument) &&
            'elementId' in firstArgument &&
            firstArgument.elementId === 'viewport-input'
          ) {
            const resetElement = commandArguments[1];
            const serializedViewport = commandArguments[2];
            assert.equal(isRecord(resetElement), true);
            assert.equal(
              isRecord(resetElement) &&
                'elementId' in resetElement &&
                resetElement.elementId,
              'reset-control',
            );
            if (typeof serializedViewport !== 'string') {
              throw new Error('Expected a serialized viewport string');
            }
            const parsed = JSON.parse(serializedViewport) as {
              x: number;
              y: number;
              scale: number;
            };
            pendingViewport = { ...parsed };
            viewportWrites.push({ ...parsed });
          } else {
            assert.equal(
              isRecord(firstArgument) &&
                'elementId' in firstArgument &&
                firstArgument.elementId,
              'reset-control',
            );
          }
          performClickAt(750);
          return;
        }
        assert.equal(script, 'macos: click');
        if (typeof firstArgument === 'string') {
          throw new Error('Fake coordinate click requires arguments');
        }
        assert.equal(isRecord(firstArgument), true);
        if (
          isRecord(firstArgument) &&
          'elementId' in firstArgument &&
          typeof firstArgument.elementId === 'string'
        ) {
          const rect = rects.get(firstArgument.elementId);
          if (rect === undefined) {
            throw new Error(`Unknown fake element ${firstArgument.elementId}`);
          }
          performClickAt(rect.x + rect.width / 2);
          return;
        }
        if (
          !isRecord(firstArgument) ||
          !('x' in firstArgument) ||
          typeof firstArgument.x !== 'number'
        ) {
          throw new Error('Fake coordinate click requires x');
        }
        performClickAt(firstArgument.x);
      },
      async waitUntil(condition: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 5; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error('fake timeout');
      },
      async checkElement(element: FakeElement, tag: string) {
        visualCalls.push(`${element.elementId}:${tag}`);
        return 0;
      },
    },
    false,
  );

  return {
    urls,
    relaunches,
    clicked,
    selectors,
    visualCalls,
    resetStatusReads,
    viewportWrites,
  };
}

for (const automationProfile of [
  MACOS_MAC2_PROFILE,
  MACOS_EMBEDDED_PROFILE,
] as const) {
  test(`failed cheap reset on ${automationProfile.id} relaunches exactly once before reopening the workspace`, async () => {
    const recording = installScenarioBrowser(MACOS_TARGET, automationProfile, {
      initialAccessibilityEnabled: true,
      initialScreen: 'editor',
      cheapResetFails: true,
    });

    await createApp(
      MACOS_TARGET,
      automationProfile,
      createInput(MACOS_TARGET, automationProfile),
    ).prepareScenario('empty');

    assert.deepEqual(recording.relaunches, ['reloadSession']);
    assert.deepEqual(recording.clicked, ['reset', 'workspace', 'reset']);
  });

  test(`failed cheap reset on ${automationProfile.id} continues from an editor restored by reload`, async () => {
    const recording = installScenarioBrowser(MACOS_TARGET, automationProfile, {
      initialAccessibilityEnabled: true,
      initialScreen: 'editor',
      cheapResetFails: true,
      recoveredScreen: 'editor',
    });

    await createApp(
      MACOS_TARGET,
      automationProfile,
      createInput(MACOS_TARGET, automationProfile),
    ).prepareScenario('empty');

    assert.deepEqual(recording.relaunches, ['reloadSession']);
    assert.deepEqual(recording.clicked, ['reset', 'reset']);
  });

  test(`initial cold and successful cheap setup on ${automationProfile.id} preserve the native session`, async () => {
    const coldRecording = installScenarioBrowser(
      MACOS_TARGET,
      automationProfile,
    );
    await createApp(
      MACOS_TARGET,
      automationProfile,
      createInput(MACOS_TARGET, automationProfile),
    ).prepareScenario('empty');
    assert.deepEqual(coldRecording.relaunches, []);

    const cheapRecording = installScenarioBrowser(
      MACOS_TARGET,
      automationProfile,
      {
        initialAccessibilityEnabled: true,
        initialScreen: 'editor',
      },
    );
    await createApp(
      MACOS_TARGET,
      automationProfile,
      createInput(MACOS_TARGET, automationProfile),
    ).prepareScenario('empty');
    assert.deepEqual(cheapRecording.relaunches, []);
    assert.deepEqual(cheapRecording.clicked, ['reset']);
  });
}

for (const [target, automationProfile] of [
  [WEB_TARGET, WEB_CHROMIUM_PROFILE],
  [MACOS_TARGET, MACOS_MAC2_PROFILE],
] as const) {
  test(`scenario preparation on ${target.id} uses visible controls and exact renderer`, async () => {
    const recording = installScenarioBrowser(target, automationProfile);

    await createApp(
      target,
      automationProfile,
      createInput(target, automationProfile),
    ).prepareScenario('empty');

    assert.deepEqual(recording.urls, target.host === 'web' ? ['/'] : []);
    assert.deepEqual(recording.relaunches, []);
    assert.deepEqual(recording.clicked, ['workspace', 'reset']);
    assert.deepEqual(recording.resetStatusReads, ['value', 'value']);
  });

  test(`scenario preparation on ${target.id} establishes the same baseline when accessibility starts enabled`, async () => {
    const recording = installScenarioBrowser(target, automationProfile, {
      initialAccessibilityEnabled: true,
    });

    await createApp(
      target,
      automationProfile,
      createInput(target, automationProfile),
    ).prepareScenario('empty');

    assert.deepEqual(recording.clicked, ['workspace', 'reset']);
  });
}

test('cold scenario preparation does not depend on the product panels being open', async () => {
  const recording = installScenarioBrowser(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
  );

  await createApp(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    createInput(MACOS_TARGET, MACOS_EMBEDDED_PROFILE),
  ).prepareScenario('empty');

  assert.deepEqual(recording.clicked, ['workspace', 'reset']);
});

test('web scenario preparation applies and acknowledges an exact viewport', async () => {
  const recording = installScenarioBrowser(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  const viewport = { x: 275, y: -140, scale: 0.125 };

  await createApp(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE),
  ).prepareScenario('empty', { viewport });

  assert.deepEqual(recording.viewportWrites, [viewport]);
  assert.equal(recording.clicked.at(-1), 'reset');
});

test('scenario preparation threads explicit session-storage preservation through the bridge', async () => {
  const recording = installScenarioBrowser(WEB_TARGET, WEB_CHROMIUM_PROFILE, {
    initialAccessibilityEnabled: true,
    initialScreen: 'editor',
  });

  await createApp(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE),
  ).prepareScenario('text-properties', { sessionStorage: 'preserve' });

  assert.equal(recording.clicked.at(-1), 'reset');
});

test('scenario preparation supports the component instance override fixture', async () => {
  const recording = installScenarioBrowser(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  await createApp(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE),
  ).prepareScenario('component-instance-property-overrides');
  assert.equal(recording.clicked.at(-1), 'reset');
});

test('one canonical target survives active-target mutation across app, editor, locator, and visual', async () => {
  setActiveTarget(WEB_TARGET);
  configureAutomationProfile(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  configureExecution(testExecution(WEB_TARGET, WEB_CHROMIUM_PROFILE));
  const recording = installScenarioBrowser(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  const harness = createHarness();
  // Mutating the active target AFTER createHarness() must not retarget the
  // harness — the target is captured once at construction.
  setActiveTarget(MACOS_TARGET);

  assert.equal(harness.target, WEB_TARGET);
  assert.equal(harness.app.keyboard, harness.input.keyboard);
  await harness.app.prepareScenario('empty');
  beginTestFile({
    file: '/repo/e2e/specs/editor/creation/create-frame.e2e.ts',
  });
  try {
    await harness.editor.canvas.matchVisual('rectangle-moved');
  } finally {
    endTestFile();
  }

  assert.deepEqual(recording.urls, ['/']);
  assert.deepEqual(recording.clicked, ['workspace', 'reset']);
  assert.deepEqual(recording.visualCalls, ['canvas:rectangle-moved']);
  assert.equal(
    recording.selectors.some((selector) =>
      selector.startsWith('-ios predicate'),
    ),
    false,
  );
  assert.equal(
    recording.selectors.every(
      (selector) =>
        isAccessibleNameQuery(selector) ||
        selector ===
          '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"]',
    ),
    true,
  );
});

test('harness construction rejects an execution profile for another target', () => {
  setActiveTarget(WEB_TARGET);
  configureExecution(testExecution(MACOS_TARGET));

  assert.throws(
    () => createHarness(),
    /execution profile.*macos-metal.*not active target.*web-chromium-wasm/i,
  );

  configureExecution(testExecution(WEB_TARGET));
});

for (const [target, profile] of [
  [WEB_TARGET, WEB_CHROMIUM_PROFILE],
  [MACOS_TARGET, MACOS_EMBEDDED_PROFILE],
  [MACOS_TARGET, MACOS_MAC2_PROFILE],
] as const) {
  test(`cold session reset on ${profile.id} prepares the empty scenario only after reopening the editor`, async () => {
    const recording = installScenarioBrowser(target, profile);
    const app = createApp(target, profile, createInput(target, profile));
    await app.prepareScenario('text-properties');
    await app.session.reset();
    assert.deepEqual(recording.clicked, [
      'workspace',
      'reset',
      'storage',
      'workspace',
      'reset',
    ]);
    assert.ok(
      recording.selectors.includes(
        selectorForAccessibleName(
          target,
          profile,
          'Prepare E2E scenario: empty',
        ),
      ),
    );
    assert.equal(recording.clicked.at(-1), 'reset');
  });
}
