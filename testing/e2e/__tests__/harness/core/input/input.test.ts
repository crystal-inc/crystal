import { screenRectMatches } from '../../../../harness/core/input/geometry.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { _setGlobal as setWdioGlobal, browser } from '@wdio/globals';

import {
  clearActionTrace,
  readActionTrace,
  type InputActionTraceEntry,
} from '../../../../harness/core/input/actionTrace.ts';
import { createControlActivation } from '../../../../harness/core/input/controlActivation.ts';
import {
  clickGesture,
  wheelGesture,
} from '../../../../harness/core/input/gesture.ts';
import {
  createInput,
  InputUnavailableError,
  performSinglePointerProgram,
  pointInBounds,
  type DragDestination,
  type RelativePoint,
} from '../../../../harness/core/input/input.ts';
import type { InputBinding } from '../../../../harness/core/input/binding.ts';
import {
  encodeW3cInputProgram,
  type W3cKeyInputSource,
  type W3cInputSource,
  type W3cPointerInputSource,
} from '../../../../harness/core/input/encoding/w3c.ts';
import { encodeNativePointerProgram } from '../../../../harness/core/input/encoding/nativePointer.ts';
import {
  viewportPoint,
  type InputProgram,
} from '../../../../harness/core/input/program.ts';
import { performInputProgram } from '../../../../harness/core/input/transport/transport.ts';
import {
  createInputReleaseFailureAttempt,
  performAndReleaseInputActions,
  releaseAllInputActions,
  type InputReleaseFailureAttempt,
} from '../../../../harness/core/input/transport/lifecycle.ts';
import { UnsupportedMac2MixedInputError } from '../../../../harness/core/input/transport/mac2.ts';
import {
  CapabilityUnavailableError,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../../harness/core/runtime/target.ts';
import {
  IOS_APPIUM_PROFILE,
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../../harness/core/runtime/automationProfile.ts';
import {
  NATIVE_POINTER_PROTOCOL_VERSION,
  type NativePerformSuccess,
  type NativePointerProgramRequest,
} from '../../../../services/nativeRuntime/pointerProtocol.ts';
import { isPointerAimQuestion, unobstructedAim } from './_fakeInput.ts';
import { NATIVE_E2E_PROFILE } from '../../../../config/nativeE2EArtifact.ts';

// These recording drivers model native controls, without a DOM Canvas surface.
function _setGlobal(...args: Parameters<typeof setWdioGlobal>): void {
  const [key, value] = args;
  if (
    key === 'browser' &&
    value !== null &&
    typeof value === 'object' &&
    !('$$' in value)
  ) {
    Object.defineProperty(value, '$$', { value: async () => [] });
  }
  setWdioGlobal(...args);
}

const BOUNDS = { x: 100, y: 200, width: 80, height: 40 } as const;
const ACTIVATE_CRYSTAL = Object.freeze({
  command: 'macos: activateApp',
  parameters: Object.freeze({ bundleId: NATIVE_E2E_PROFILE.identifier }),
});
const TARGET = Object.freeze({
  async bounds() {
    return BOUNDS;
  },
});

interface WebRecording {
  readonly performCalls: Array<{
    readonly context: string;
    readonly actions: readonly W3cInputSource[];
  }>;
  readonly releaseCalls: Array<{ readonly context: string }>;
  readonly classicCalls: string[];
  readonly executeCalls: unknown[];
}

function installWebBrowser(options?: {
  readonly performError?: Error;
  readonly releaseError?: Error;
}): WebRecording {
  const performCalls: WebRecording['performCalls'] = [];
  const releaseCalls: WebRecording['releaseCalls'] = [];
  const classicCalls: string[] = [];
  const executeCalls: unknown[] = [];
  _setGlobal(
    'browser',
    {
      isBidi: true,
      action() {
        classicCalls.push('action');
        throw new Error('classic action must not be used');
      },
      // `executeCalls` means "a NAMED command was run", which is what every
      // assertion below reads it as. Scrolling a control into view also travels
      // this channel (it asks the document to do it rather than firing a wheel
      // (see `scrollControlIntoView`)) and it arrives as a FUNCTION, so it is
      // told apart here instead of being counted as a command nobody sent.
      async execute(...parameters: unknown[]) {
        if (typeof parameters[0] === 'function') return undefined;
        executeCalls.push(parameters);
        return undefined;
      },
      async browsingContextGetTree() {
        return { contexts: [{ context: 'top-level-context' }] };
      },
      async inputPerformActions(
        parameters: WebRecording['performCalls'][number],
      ) {
        performCalls.push(parameters);
        if (options?.performError !== undefined) throw options.performError;
      },
      async inputReleaseActions(parameters: { context: string }) {
        releaseCalls.push(parameters);
        if (options?.releaseError !== undefined) throw options.releaseError;
      },
      async getElementRect() {
        return BOUNDS;
      },
    },
    false,
  );
  return { performCalls, releaseCalls, classicCalls, executeCalls };
}

interface MacRecording {
  readonly performCalls: Array<readonly W3cInputSource[]>;
  readonly pauseCalls: number[];
  readonly releaseCalls: number[];
  readonly nativeCalls: NativePointerProgramRequest[];
  readonly nativeReleaseCalls: number[];
  readonly executeCalls: Array<{
    readonly command: string;
    readonly parameters: Readonly<Record<string, unknown>>;
  }>;
  readonly classicCalls: string[];
}

function installMacBrowser(options?: {
  readonly performError?: Error;
  readonly nativeError?: Error;
  readonly nativeReleaseError?: Error;
  readonly nativeReleaseErrors?: readonly (Error | undefined)[];
  readonly executeError?: Error;
  readonly releaseError?: Error;
  readonly releaseErrors?: readonly (Error | undefined)[];
}): MacRecording {
  const performCalls: MacRecording['performCalls'] = [];
  const pauseCalls: number[] = [];
  const releaseCalls: number[] = [];
  const nativeCalls: NativePointerProgramRequest[] = [];
  const nativeReleaseCalls: number[] = [];
  const executeCalls: MacRecording['executeCalls'] = [];
  const classicCalls: string[] = [];
  const releaseErrors = [...(options?.releaseErrors ?? [])];
  const nativeReleaseErrors = [...(options?.nativeReleaseErrors ?? [])];
  _setGlobal(
    'browser',
    {
      action() {
        classicCalls.push('action');
        throw new Error('classic action must not be used');
      },
      async performActions(sources: readonly W3cInputSource[]) {
        performCalls.push(sources);
        if (options?.performError !== undefined) throw options.performError;
      },
      async pause(duration: number) {
        pauseCalls.push(duration);
      },
      async releaseActions() {
        releaseCalls.push(releaseCalls.length + 1);
        const releaseError = releaseErrors.shift() ?? options?.releaseError;
        if (releaseError !== undefined) throw releaseError;
      },
      async crystalPerformNativePointer(
        request: NativePointerProgramRequest,
      ): Promise<NativePerformSuccess> {
        nativeCalls.push(request);
        if (options?.nativeError !== undefined) throw options.nativeError;
        return nativePerformSuccess(request);
      },
      async crystalReleaseNativePointer() {
        nativeReleaseCalls.push(nativeReleaseCalls.length + 1);
        const nativeReleaseError =
          nativeReleaseErrors.shift() ?? options?.nativeReleaseError;
        if (nativeReleaseError !== undefined) throw nativeReleaseError;
      },
      async execute(
        command: string,
        parameters: Readonly<Record<string, unknown>>,
      ) {
        executeCalls.push({ command, parameters });
        if (options?.executeError !== undefined) throw options.executeError;
      },
      async getElementRect() {
        return BOUNDS;
      },
      async getWindowRect() {
        return { x: 0, y: 0, width: 1440, height: 900 };
      },
    },
    false,
  );
  return {
    performCalls,
    pauseCalls,
    releaseCalls,
    nativeCalls,
    nativeReleaseCalls,
    executeCalls,
    classicCalls,
  };
}

interface EmbeddedRecording {
  readonly nativeCalls: unknown[];
  readonly nativeHeldCalls: unknown[];
  readonly nativeReleaseCalls: number[];
  readonly w3cPerformCalls: Array<readonly W3cInputSource[]>;
  readonly w3cReleaseCalls: number[];
}

function nativePerformSuccess(
  request: NativePointerProgramRequest,
): NativePerformSuccess {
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
      position: null,
      pressedButtons: [],
      pressedModifiers: [],
      pressedKeys: [],
    },
    nativeDispatchLog: [],
  };
}

function installEmbeddedBrowser(): EmbeddedRecording {
  const nativeCalls: unknown[] = [];
  const nativeHeldCalls: unknown[] = [];
  const nativeReleaseCalls: number[] = [];
  const w3cPerformCalls: Array<readonly W3cInputSource[]> = [];
  const w3cReleaseCalls: number[] = [];
  _setGlobal(
    'browser',
    {
      async crystalPerformNativePointer(
        request: NativePointerProgramRequest,
      ): Promise<NativePerformSuccess> {
        nativeCalls.push(request);
        return nativePerformSuccess(request);
      },
      async crystalBeginNativePointer(
        request: NativePointerProgramRequest,
      ): Promise<NativePerformSuccess> {
        nativeHeldCalls.push(request);
        return nativePerformSuccess(request);
      },
      async crystalReleaseNativePointer() {
        nativeReleaseCalls.push(nativeReleaseCalls.length + 1);
      },
      async performActions(sources: readonly W3cInputSource[]) {
        w3cPerformCalls.push(sources);
      },
      async releaseActions() {
        w3cReleaseCalls.push(w3cReleaseCalls.length + 1);
      },
      async getElementRect() {
        return BOUNDS;
      },
    },
    false,
  );
  return {
    nativeCalls,
    nativeHeldCalls,
    nativeReleaseCalls,
    w3cPerformCalls,
    w3cReleaseCalls,
  };
}

interface TouchRecording {
  readonly actionCalls: Array<Readonly<Record<string, unknown>>>;
  readonly performCalls: number[];
  readonly multiActions: number[];
  readonly elementRectCalls: string[];
  readonly sequenceTransportCalls: string[];
}

function installTouchBrowser(): TouchRecording {
  const actionCalls: TouchRecording['actionCalls'] = [];
  const performCalls: number[] = [];
  const multiActions: number[] = [];
  const elementRectCalls: string[] = [];
  const sequenceTransportCalls: string[] = [];
  _setGlobal(
    'browser',
    {
      action(type: string, options?: Readonly<Record<string, unknown>>) {
        actionCalls.push({ type, options });
        const chain = {
          move() {
            return chain;
          },
          down() {
            return chain;
          },
          up() {
            return chain;
          },
          pause() {
            return chain;
          },
          async perform() {
            performCalls.push(1);
          },
        };
        return chain;
      },
      async actions(sources: readonly unknown[]) {
        multiActions.push(sources.length);
      },
      async performActions() {
        sequenceTransportCalls.push('macos-w3c');
      },
      async inputPerformActions() {
        sequenceTransportCalls.push('web-bidi');
      },
      async getElementRect(elementId: string) {
        elementRectCalls.push(elementId);
        return BOUNDS;
      },
    },
    false,
  );
  return {
    actionCalls,
    performCalls,
    multiActions,
    elementRectCalls,
    sequenceTransportCalls,
  };
}

function assertUnavailableContract(
  sequenceId: string,
  assertCause: (cause: unknown) => void,
): (error: unknown) => boolean {
  return (error: unknown) => {
    assert.ok(error instanceof InputUnavailableError);
    assert.equal(error.name, 'InputUnavailableError');
    assert.equal(error.adapterKey, 'appium-touch');
    assert.equal(error.sequenceId, sequenceId);
    assertCause(error.cause);
    return true;
  };
}

test('public pointer input exposes only the approved physical day-zero surface', () => {
  installWebBrowser();
  const input = createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE);

  assert.deepEqual(
    Object.keys(input).sort(),
    [
      'clickBounds',
      'clickControl',
      'beginDragBoundsBy',
      'beginHover',
      'doubleClick',
      'dragBounds',
      'dragBoundsAndCancel',
      'dragBoundsBy',
      'dragBoundsThrough',
      'keyboard',
      'longPress',
      'movePointerTo',
      'pinch',
      'rightClick',
      'rightClickControl',
      'releaseAll',
      'sequence',
      'wheel',
    ].sort(),
  );

  if (false) {
    const to: DragDestination = { to: { x: 0.75, y: 0.25 } };
    const by: DragDestination = { by: { x: 30, y: -10 } };
    input.dragBoundsAndCancel(BOUNDS, to);
    input.dragBoundsAndCancel(BOUNDS, by);
    // @ts-expect-error A destination cannot guess between relative and delta coordinates.
    const _ambiguous: DragDestination = { x: 1, y: 1 };
    // @ts-expect-error A destination has exactly one discriminant.
    const _both: DragDestination = { to: { x: 0, y: 0 }, by: { x: 1, y: 1 } };
  }
});

test('releaseAll routes cleanup through the active automation profile', async () => {
  const web = installWebBrowser();
  await createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE).releaseAll();
  assert.deepEqual(web.releaseCalls, [{ context: 'top-level-context' }]);

  const macos = installMacBrowser();
  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).releaseAll();
  assert.deepEqual(macos.releaseCalls, [1]);
  assert.deepEqual(macos.nativeReleaseCalls, [1]);

  const embeddedNativeReleases: number[] = [];
  const embeddedW3cReleases: number[] = [];
  _setGlobal(
    'browser',
    {
      async crystalReleaseNativePointer() {
        embeddedNativeReleases.push(embeddedNativeReleases.length + 1);
      },
      async releaseActions() {
        embeddedW3cReleases.push(embeddedW3cReleases.length + 1);
      },
    },
    false,
  );
  await createInput(MACOS_TARGET, MACOS_EMBEDDED_PROFILE).releaseAll();
  assert.deepEqual(embeddedNativeReleases, [1]);
  assert.deepEqual(embeddedW3cReleases, []);
});

test('Mac2 releaseAll preserves W3C failure as primary, records native cleanup failure, and retries both channels', async () => {
  const w3cFailure = new Error('W3C release failed');
  const nativeFailure = new Error('native release failed');
  const recording = installMacBrowser({
    releaseErrors: [w3cFailure, undefined],
    nativeReleaseErrors: [nativeFailure, undefined],
  });
  const attempt = createInputReleaseFailureAttempt();

  await assert.rejects(
    releaseAllInputActions(MACOS_MAC2_PROFILE, browser, attempt),
    (error: unknown) => {
      assert.equal(error, w3cFailure);
      assert.deepEqual(attempt.consume(error), {
        performFailure: w3cFailure,
        releaseFailure: nativeFailure,
      });
      return true;
    },
  );
  await releaseAllInputActions(MACOS_MAC2_PROFILE, browser);

  assert.deepEqual(recording.releaseCalls, [1, 2]);
  assert.deepEqual(recording.nativeReleaseCalls, [1, 2]);
});

test('Appium binding accepts only encoded pointer sources as an ordinary object', () => {
  const bindingSource = readFileSync(
    new URL('../../../../harness/core/input/binding.ts', import.meta.url),
    'utf8',
  );
  const touchSource = readFileSync(
    new URL('../../../../harness/core/input/touch.ts', import.meta.url),
    'utf8',
  );

  assert.match(
    bindingSource,
    /perform\(source: W3cPointerInputSource\): Promise<void>/,
  );
  assert.doesNotMatch(
    bindingSource,
    /\b(?:InputSource|PointerInputSource|PointerStep)\b/,
  );
  assert.match(
    touchSource,
    /async perform\(source: W3cPointerInputSource\): Promise<void>/,
  );
  assert.doesNotMatch(touchSource, /case "key"|case "wheel"|Object\.freeze/);

  if (false) {
    const binding: InputBinding = {
      async perform() {},
      async performControlClick() {},
    };
    const keySource: W3cKeyInputSource = {
      type: 'key',
      id: 'crystal-keyboard',
      actions: [],
    };
    // @ts-expect-error Appium bindings accept encoded pointer sources only.
    binding.perform(keySource);
  }
});

function namedGestureOperations(input: ReturnType<typeof createInput>): Array<{
  readonly name: string;
  readonly perform: () => Promise<void>;
  readonly sourceTypes: readonly string[];
}> {
  return [
    {
      name: 'Shift click',
      perform: () => input.clickBounds(BOUNDS, { whileHolding: ['Shift'] }),
      sourceTypes: ['key', 'pointer'],
    },
    {
      name: 'Space drag',
      perform: () =>
        input.dragBounds({
          bounds: BOUNDS,
          from: { x: 0.2, y: 0.5 },
          to: { x: 0.8, y: 0.5 },
          whileHolding: ['Space'],
        }),
      sourceTypes: ['key', 'pointer'],
    },
    {
      name: 'middle drag',
      perform: () =>
        input.dragBoundsBy(BOUNDS, { x: 40, y: 20 }, { button: 'middle' }),
      sourceTypes: ['pointer'],
    },
    {
      name: 'modifier wheel',
      perform: () =>
        input.wheel(BOUNDS, { deltaY: 240, whileHolding: ['Control'] }),
      sourceTypes: ['key', 'wheel'],
    },
    {
      name: 'hover',
      perform: () => input.movePointerTo(BOUNDS, { x: 0.25, y: 0.75 }),
      sourceTypes: ['pointer'],
    },
    {
      name: 'drag through',
      perform: () =>
        input.dragBoundsThrough(BOUNDS, [
          { x: 0.1, y: 0.1 },
          { x: 0.5, y: 0.8 },
          { x: 0.9, y: 0.2 },
        ]),
      sourceTypes: ['pointer'],
    },
    {
      name: 'drag and cancel',
      perform: () =>
        input.dragBoundsAndCancel(BOUNDS, { by: { x: 60, y: 30 } }),
      sourceTypes: ['key', 'pointer'],
    },
  ];
}

function assertCompleteSources(
  sources: readonly W3cInputSource[] | undefined,
  sourceTypes: readonly string[],
  message: string,
): void {
  assert.ok(sources !== undefined && sources.length > 0, message);
  assert.deepEqual(
    sources.map((source) => source.type),
    sourceTypes,
    message,
  );
  const [tickCount] = sources.map((source) => source.actions.length);
  assert.ok(
    tickCount !== undefined &&
      tickCount > 0 &&
      sources.every((source) => source.actions.length === tickCount),
    `${message}: every source must carry the complete aligned tick sequence`,
  );
}

test('web named gestures each submit exactly one complete compiled sequence', async () => {
  const recording = installWebBrowser();
  const operations = namedGestureOperations(
    createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE),
  );

  for (const [index, operation] of operations.entries()) {
    await operation.perform();
    assert.equal(recording.performCalls.length, index + 1, operation.name);
    assert.equal(recording.releaseCalls.length, index + 1, operation.name);
    assertCompleteSources(
      recording.performCalls[index]?.actions,
      operation.sourceTypes,
      operation.name,
    );
  }
  assert.deepEqual(recording.classicCalls, []);
  assert.deepEqual(recording.executeCalls, []);
});

test('held hover moves with Option down and no pointer button pressed', async () => {
  const recording = installWebBrowser();
  const input = createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  const held = await input.beginHover(BOUNDS, 'Alt');
  const sources = recording.performCalls[0]?.actions;
  assert.ok(sources);
  const pointer = sources.find((source) => source.type === 'pointer');
  const key = sources.find((source) => source.type === 'key');
  assert.deepEqual(
    pointer?.actions.map((action) => action.type),
    ['pause', 'pointerMove'],
  );
  assert.deepEqual(
    key?.actions.map((action) => action.type),
    ['keyDown', 'pause'],
  );
  assert.deepEqual(recording.releaseCalls, []);
  await held.release();
  assert.equal(recording.releaseCalls.length, 1);
});

test('nested hover holds both modifiers before moving the pointer and releases them together', async () => {
  const recording = installWebBrowser();
  const input = createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  const held = await input.beginHover(BOUNDS, 'Alt', 'Meta');
  const sources = recording.performCalls[0]?.actions;
  assert.ok(sources);
  assert.deepEqual(
    sources
      .find((source) => source.type === 'pointer')
      ?.actions.map((action) => action.type),
    ['pause', 'pause', 'pointerMove'],
  );
  assert.deepEqual(
    sources
      .find((source) => source.type === 'key')
      ?.actions.map((action) => action.type),
    ['keyDown', 'keyDown', 'pause'],
  );
  assert.deepEqual(recording.releaseCalls, []);
  await held.release();
  assert.equal(recording.releaseCalls.length, 1);
});

test('web beginDragBoundsBy leaves the button and modifier held for a probe, then releases once', async () => {
  const recording = installWebBrowser();
  const input = createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE);

  const held = await input.beginDragBoundsBy(
    BOUNDS,
    { x: 60, y: 40 },
    { whileHolding: ['Control'] },
  );
  assert.equal(recording.performCalls.length, 1);
  assert.deepEqual(recording.releaseCalls, []);
  const sources = recording.performCalls[0]?.actions;
  assert.ok(sources);
  const pointer = sources.find((source) => source.type === 'pointer');
  const key = sources.find((source) => source.type === 'key');
  assert.equal(pointer?.actions.at(-1)?.type, 'pointerMove');
  assert.equal(key?.actions[0]?.type, 'keyDown');
  assert.equal(
    key?.actions.some((action) => action.type === 'keyUp'),
    false,
  );

  const probeFailure = new Error('live screenshot failed');
  await assert.rejects(
    async () => {
      try {
        throw probeFailure;
      } finally {
        await held.release();
      }
    },
    (error) => error === probeFailure,
  );
  await held.release();
  assert.deepEqual(recording.releaseCalls, [{ context: 'top-level-context' }]);
});

test('held release failure is stable across duplicate public release calls', async () => {
  const releaseFailure = new Error('release failed');
  const recording = installWebBrowser({ releaseError: releaseFailure });
  const held = await createInput(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
  ).beginDragBoundsBy(BOUNDS, { x: 20, y: 10 });

  await assert.rejects(held.release(), (error) => error === releaseFailure);
  await assert.rejects(held.release(), (error) => error === releaseFailure);
  assert.deepEqual(recording.releaseCalls, [{ context: 'top-level-context' }]);
});

test('web held dispatch preserves its protocol failure after cleanup', async () => {
  const performFailure = new Error('held perform failed');
  const recording = installWebBrowser({ performError: performFailure });
  const input = createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE);

  await assert.rejects(
    input.beginDragBoundsBy(BOUNDS, { x: 20, y: 10 }),
    (error) => error === performFailure,
  );
  assert.equal(recording.performCalls.length, 1);
  assert.deepEqual(recording.releaseCalls, [{ context: 'top-level-context' }]);
});

test('web held dual failure keeps the perform error primary and records cleanup evidence', async () => {
  clearActionTrace();
  const performFailure = new Error('held perform failed');
  const cleanupFailure = new Error('held cleanup failed');
  const recording = installWebBrowser({
    performError: performFailure,
    releaseError: cleanupFailure,
  });
  const input = createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE);

  await assert.rejects(
    input.beginDragBoundsBy(BOUNDS, { x: 20, y: 10 }),
    (error) => error === performFailure,
  );
  assert.equal(recording.performCalls.length, 1);
  assert.deepEqual(recording.releaseCalls, [{ context: 'top-level-context' }]);
  const [entry] = readActionTrace();
  assert.ok(entry && 'sources' in entry);
  assert.equal(entry.id, 'held-drag');
  assert.equal(entry.outcome, 'failed');
  assert.deepEqual(entry.error, {
    name: 'Error',
    message: 'held perform failed',
  });
  assert.deepEqual(entry.cleanupError, {
    name: 'Error',
    message: 'held cleanup failed',
  });
});

test('unsupported profiles reject held drag before any pointer dispatch', async () => {
  const recording = installMacBrowser();
  const input = createInput(MACOS_TARGET, MACOS_MAC2_PROFILE);

  await assert.rejects(
    input.beginDragBoundsBy(BOUNDS, { x: 60, y: 40 }),
    (error: unknown) => {
      assert.ok(error instanceof InputUnavailableError);
      assert.equal(error.adapterKey, 'macos-w3c');
      assert.equal(error.sequenceId, 'held-drag');
      return true;
    },
  );
  assert.deepEqual(recording.performCalls, []);
  assert.deepEqual(recording.releaseCalls, []);
  assert.deepEqual(recording.nativeCalls, []);
  assert.deepEqual(recording.executeCalls, []);
});

test('Mac2 public modifier-pointer gestures use native dispatch while scroll stays an atomic XCTest extension', async () => {
  const recording = installMacBrowser();
  const input = createInput(MACOS_TARGET, MACOS_MAC2_PROFILE);

  await input.clickBounds(BOUNDS, { whileHolding: ['Shift'] });
  await input.wheel(BOUNDS, {
    deltaY: 240,
    whileHolding: ['Control'],
  });
  await input.movePointerTo(BOUNDS, { x: 0.25, y: 0.75 });

  assert.deepEqual(recording.executeCalls, [
    ACTIVATE_CRYSTAL,
    ACTIVATE_CRYSTAL,
    {
      command: 'macos: scroll',
      parameters: {
        x: 140,
        y: 220,
        deltaX: 0,
        deltaY: 240,
        keyModifierFlags: 4,
      },
    },
    ACTIVATE_CRYSTAL,
  ]);
  assert.deepEqual(recording.nativeCalls, [
    encodeNativePointerProgram(
      clickGesture(viewportPoint(140, 220), {
        whileHolding: ['Shift'],
      }),
      'screen-points',
    ),
  ]);
  assert.equal(recording.performCalls.length, 1);
  assertCompleteSources(
    recording.performCalls[0],
    ['pointer'],
    'pointer-only hover',
  );
  assert.deepEqual(recording.releaseCalls, [1]);
  assert.deepEqual(recording.classicCalls, []);
});

test('Mac2 resolves Space then Shift pointer programs independently on one Input instance', async () => {
  const recording = installMacBrowser();
  const input = createInput(MACOS_TARGET, MACOS_MAC2_PROFILE);

  await assert.rejects(
    input.clickBounds(BOUNDS, { whileHolding: ['Space'] }),
    UnsupportedMac2MixedInputError,
  );
  await input.clickBounds(BOUNDS, { whileHolding: ['Shift'] });

  assert.equal(recording.nativeCalls.length, 1);
  assert.deepEqual(recording.executeCalls, [ACTIVATE_CRYSTAL]);
});

test('Mac2 resolves Shift then Space pointer programs independently on one Input instance', async () => {
  const recording = installMacBrowser();
  const input = createInput(MACOS_TARGET, MACOS_MAC2_PROFILE);

  await input.clickBounds(BOUNDS, { whileHolding: ['Shift'] });
  await assert.rejects(
    input.clickBounds(BOUNDS, { whileHolding: ['Space'] }),
    UnsupportedMac2MixedInputError,
  );

  assert.equal(recording.nativeCalls.length, 1);
  assert.deepEqual(recording.executeCalls, [ACTIVATE_CRYSTAL]);
});

test('Mac2 ordinary pointer input is one complete canonical W3C request', async () => {
  const recording = installMacBrowser();

  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickBounds(BOUNDS);

  assert.equal(recording.performCalls.length, 1);
  assert.equal(recording.releaseCalls.length, 1);
  assert.deepEqual(
    recording.performCalls[0],
    encodeW3cInputProgram(clickGesture(viewportPoint(140, 220))),
  );
  assert.deepEqual(recording.executeCalls, [ACTIVATE_CRYSTAL]);
  assert.deepEqual(recording.classicCalls, []);
});

test('Mac2 rejects Space drag but routes drag-and-cancel through one native program', async () => {
  const recording = installMacBrowser();
  const input = createInput(MACOS_TARGET, MACOS_MAC2_PROFILE);

  await assert.rejects(
    input.dragBounds({
      bounds: BOUNDS,
      from: { x: 0.2, y: 0.5 },
      to: { x: 0.8, y: 0.5 },
      whileHolding: ['Space'],
    }),
    /Space/,
  );
  await input.dragBoundsAndCancel(BOUNDS, { by: { x: 60, y: 30 } });
  assert.deepEqual(recording.performCalls, []);
  assert.deepEqual(recording.pauseCalls, []);
  assert.deepEqual(recording.releaseCalls, []);
  assert.equal(recording.nativeCalls.length, 1);
  assert.deepEqual(recording.executeCalls, [ACTIVATE_CRYSTAL]);
});

test('embedded input uses native pointer and wheel while keeping standalone keyboard on W3C', async () => {
  const recording = installEmbeddedBrowser();
  const input = createInput(MACOS_TARGET, MACOS_EMBEDDED_PROFILE);

  await input.clickBounds(BOUNDS);
  await input.keyboard.press('Enter');
  await input.wheel(BOUNDS, { deltaY: 120 });

  assert.deepEqual(recording.nativeCalls, [
    encodeNativePointerProgram(clickGesture(viewportPoint(140, 220))),
    encodeNativePointerProgram(
      wheelGesture(viewportPoint(140, 220), { deltaY: 120 }),
    ),
  ]);
  assert.deepEqual(
    recording.w3cPerformCalls.map((sources) =>
      sources.map((source) => source.type),
    ),
    [['key']],
  );
  assert.deepEqual(recording.w3cReleaseCalls, [1]);
});

test('embedded drag-and-cancel uses one atomic native pointer-key program', async () => {
  const recording = installEmbeddedBrowser();
  const input = createInput(MACOS_TARGET, MACOS_EMBEDDED_PROFILE);

  await input.dragBoundsAndCancel(BOUNDS, { by: { x: 60, y: 30 } });

  assert.equal(recording.nativeCalls.length, 1);
  assert.deepEqual(recording.nativeHeldCalls, []);
  assert.deepEqual(recording.w3cPerformCalls, []);
  assert.deepEqual(recording.w3cReleaseCalls, []);
  assert.deepEqual(recording.nativeReleaseCalls, []);
});

test('embedded input routes a matched modifier click through one native program', async () => {
  const recording = installEmbeddedBrowser();

  await createInput(MACOS_TARGET, MACOS_EMBEDDED_PROFILE).clickBounds(BOUNDS, {
    whileHolding: ['Shift'],
  });
  assert.deepEqual(recording.nativeCalls, [
    encodeNativePointerProgram(
      clickGesture(viewportPoint(140, 220), {
        whileHolding: ['Shift'],
      }),
    ),
  ]);
  assert.deepEqual(recording.w3cPerformCalls, []);
  assert.deepEqual(recording.w3cReleaseCalls, []);
});

test('composer is public and preserves its whole multi-source sequence on web and Mac2', async () => {
  for (const platform of ['web', 'mac'] as const) {
    const recording =
      platform === 'web' ? installWebBrowser() : installMacBrowser();
    const input =
      platform === 'web'
        ? createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE)
        : createInput(MACOS_TARGET, MACOS_MAC2_PROFILE);

    await input
      .sequence()
      .keyDown('Shift')
      .movePointerTo(TARGET)
      .pointerDown()
      .movePointerTo(TARGET, { x: 0.9, y: 0.9 })
      .pointerUp()
      .keyUp('Shift')
      .perform();

    if (platform === 'web') {
      assert.equal(recording.performCalls.length, 1, platform);
      assert.deepEqual(
        (recording as WebRecording).performCalls[0]?.actions.map(
          (source) => source.type,
        ),
        ['key', 'pointer'],
      );
    } else {
      const macRecording = recording as MacRecording;
      assert.deepEqual(macRecording.performCalls, []);
      assert.deepEqual(macRecording.releaseCalls, []);
      assert.equal(macRecording.nativeCalls.length, 1);
      assert.deepEqual(macRecording.executeCalls, [ACTIVATE_CRYSTAL]);
    }
  }
});

test('control activation is adapter-keyed: Mac2 names a control, aims only when it must take focus', async () => {
  // Naming reaches the control through the accessibility bridge, whose reported
  // geometry for a web control is not always the control's own. Aiming is kept
  // for the controls that have to end up holding keyboard focus, which naming
  // does not give a web input.
  const mac = installMacBrowser();
  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickControl({
    elementId: 'native-control',
  } as WebdriverIO.Element);
  assert.deepEqual(mac.performCalls, []);
  // Total, not filtered: naming a control is the ONLY driver command it takes.
  assert.deepEqual(mac.executeCalls, [
    { command: 'macos: click', parameters: { elementId: 'native-control' } },
  ]);

  const focusing = installMacBrowser();
  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickControl(
    { elementId: 'value-field' } as WebdriverIO.Element,
    { mustBeAimed: 'takes-focus' },
  );
  assert.deepEqual(focusing.executeCalls, [ACTIVATE_CRYSTAL]);
  assert.equal(focusing.performCalls.length, 1);
  assert.equal(
    JSON.stringify(focusing.performCalls[0]).includes('pointerDown'),
    true,
  );

  const web = installWebBrowser();
  await createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE).clickControl({
    elementId: 'web-control',
    async scrollIntoView() {},
    async execute(_script: unknown, question?: unknown) {
      if (isPointerAimQuestion(question)) return unobstructedAim(BOUNDS);
      return JSON.stringify(BOUNDS);
    },
  } as unknown as WebdriverIO.Element);
  assert.equal(web.performCalls.length, 1);
  assert.deepEqual(
    web.performCalls[0]?.actions.map((source) => source.type),
    ['pointer'],
  );
  assert.deepEqual(web.executeCalls, []);
});

test('Mac2 dispatches no wheel for a control with no named scroll container', async () => {
  // A wheel is dispatched AT A POINT, so scrolling "the window" means firing one
  // wherever the control happens to be: over the document, for anything in the
  // app's own chrome. The document scrolls: this used to pan the canvas four
  // times before clicking a page tab, and every viewport assertion afterwards
  // measured a scene the harness had moved.
  const executeCalls: string[] = [];
  let performCalls = 0;
  _setGlobal(
    'browser',
    {
      async getWindowRect() {
        return { x: 0, y: 0, width: 1440, height: 900 };
      },
      async getElementRect() {
        // Far above any clickable band: the shape that used to provoke it.
        return { x: 753, y: 54, width: 139, height: 30 };
      },
      async execute(command: string) {
        executeCalls.push(command);
      },
      async performActions() {
        performCalls += 1;
      },
      async releaseActions() {},
    },
    false,
  );

  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickControl({
    elementId: 'top-bar-tab',
  } as WebdriverIO.Element);

  assert.deepEqual(executeCalls, ['macos: click']);
  assert.equal(performCalls, 0);
});

test('Mac2 centers a low aimed control within its explicit Inspector viewport', async () => {
  const executeCalls: Array<{
    command: string;
    parameters: Readonly<Record<string, unknown>>;
  }> = [];
  const scrolledControls: unknown[] = [];
  let controlRectReads = 0;
  _setGlobal(
    'browser',
    {
      async getWindowRect() {
        return { x: 0, y: 0, width: 1440, height: 900 };
      },
      async getElementRect(elementId: string) {
        if (elementId === 'inspector') {
          return { x: 1044, y: 132, width: 264, height: 704 };
        }
        controlRectReads += 1;
        return controlRectReads === 1
          ? { x: 1060, y: 720, width: 52, height: 14 }
          : { x: 1060, y: 400, width: 52, height: 14 };
      },
      async getElementAttribute() {
        return 'Effect 1 details';
      },
      async crystalScrollAccessibleControlIntoView(request: unknown) {
        scrolledControls.push(request);
      },
      async execute(
        command: string,
        parameters: Readonly<Record<string, unknown>>,
      ) {
        executeCalls.push({ command, parameters });
      },
      async performActions() {},
      async releaseActions() {},
    },
    false,
  );

  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickControl(
    { elementId: 'property-control' } as WebdriverIO.Element,
    {
      scrollContainer: { elementId: 'inspector' } as WebdriverIO.Element,
      mustBeAimed: 'takes-focus',
    },
  );

  assert.deepEqual(scrolledControls, [
    { controlName: 'Effect 1 details', x: 1086, y: 727 },
  ]);
  assert.deepEqual(executeCalls, [ACTIVATE_CRYSTAL]);
});

test('Mac2 does not scroll a popover control through the Inspector behind it', async () => {
  let runtimeScrollCalls = 0;
  let performCalls = 0;
  _setGlobal(
    'browser',
    {
      async getElementRect(elementId: string) {
        if (elementId === 'inspector') {
          return { x: 1044, y: 90, width: 264, height: 704 };
        }
        return { x: 826, y: 678, width: 194, height: 28 };
      },
      async getElementAttribute() {
        throw new Error(
          'A popover control must not be scrolled as Inspector content',
        );
      },
      async crystalScrollAccessibleControlIntoView() {
        runtimeScrollCalls += 1;
      },
      async execute() {},
      async performActions() {
        performCalls += 1;
      },
      async releaseActions() {},
    },
    false,
  );

  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickControl(
    { elementId: 'hex-color' } as WebdriverIO.Element,
    {
      scrollContainer: { elementId: 'inspector' } as WebdriverIO.Element,
      mustBeAimed: 'takes-focus',
    },
  );

  assert.equal(runtimeScrollCalls, 0);
  assert.equal(performCalls, 1);
});

test('Mac2 keeps an aimed fixed control at the top of the Inspector', async () => {
  let runtimeScrollCalls = 0;
  let performCalls = 0;
  _setGlobal(
    'browser',
    {
      async getElementRect(elementId: string) {
        if (elementId === 'inspector') {
          return { x: 1044, y: 90, width: 264, height: 704 };
        }
        return { x: 1096, y: 146, width: 144, height: 18 };
      },
      async getElementAttribute() {
        throw new Error('A fixed top control must not be scrolled');
      },
      async crystalScrollAccessibleControlIntoView() {
        runtimeScrollCalls += 1;
      },
      async execute() {},
      async performActions() {
        performCalls += 1;
      },
      async releaseActions() {},
    },
    false,
  );

  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickControl(
    { elementId: 'node-name' } as WebdriverIO.Element,
    {
      scrollContainer: { elementId: 'inspector' } as WebdriverIO.Element,
      mustBeAimed: 'takes-focus',
    },
  );

  assert.equal(runtimeScrollCalls, 0);
  assert.equal(performCalls, 1);
});

test('Mac2 clicks a control whose center is within the visible lower window edge', async () => {
  let scrollCalls = 0;
  let clickCalls = 0;
  let performCalls = 0;
  _setGlobal(
    'browser',
    {
      async getWindowRect() {
        return { x: 0, y: 0, width: 1440, height: 900 };
      },
      async getElementRect() {
        return { x: 120, y: 824, width: 154, height: 24 };
      },
      async execute(command: string) {
        if (command === 'macos: scroll') scrollCalls += 1;
        if (command === 'macos: click') clickCalls += 1;
      },
      async performActions() {
        performCalls += 1;
      },
      async releaseActions() {},
    },
    false,
  );

  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickControl({
    elementId: 'visible-lower-edge-control',
  } as WebdriverIO.Element);

  // Inside the tolerated band, so nothing scrolls; the control is activated by
  // name, so nothing is aimed at either.
  assert.equal(scrollCalls, 0);
  assert.equal(clickCalls, 1);
  assert.equal(performCalls, 0);
});

test('Mac2 accepts a named control flush with its scroll container edge', async () => {
  let rectReads = 0;
  let runtimeScrollCalls = 0;
  let clickCalls = 0;
  _setGlobal(
    'browser',
    {
      async getWindowRect() {
        return { x: 0, y: 0, width: 1440, height: 900 };
      },
      async getElementRect(elementId: string) {
        if (elementId === 'layer-tree') {
          return { x: 136, y: 121, width: 256, height: 388 };
        }
        rectReads += 1;
        return { x: 144, y: 481, width: 240, height: 28 };
      },
      async getElementAttribute() {
        return 'Default';
      },
      async crystalScrollAccessibleControlIntoView() {
        runtimeScrollCalls += 1;
      },
      async execute(command: string) {
        if (command === 'macos: click') clickCalls += 1;
      },
      async performActions() {},
      async releaseActions() {},
    },
    false,
  );

  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickControl(
    { elementId: 'layer' } as WebdriverIO.Element,
    {
      scrollContainer: { elementId: 'layer-tree' } as WebdriverIO.Element,
    },
  );

  assert.equal(rectReads, 1);
  assert.equal(runtimeScrollCalls, 0);
  assert.equal(clickCalls, 1);
});

test('Mac2 clicks the control bounds it already verified, without a second geometry read', async () => {
  // An Appium `getElementRect` is one of the most expensive calls the Mac2
  // transport makes (~190ms), and the visibility check has already measured the
  // exact rect the click needs. Re-reading it would both double that cost on
  // every property edit and open a window for the control to move between the
  // check and the click point.
  let controlRectReads = 0;
  const actions: unknown[] = [];
  _setGlobal(
    'browser',
    {
      async getWindowRect() {
        return { x: 0, y: 0, width: 1440, height: 900 };
      },
      async getElementRect(elementId: string) {
        if (elementId === 'inspector') {
          return { x: 1044, y: 132, width: 264, height: 704 };
        }
        controlRectReads += 1;
        return { x: 1060, y: 400, width: 52, height: 20 };
      },
      async execute(command: string) {
        if (command !== 'macos: activateApp') {
          throw new Error('An in-view control must not scroll');
        }
      },
      async performActions(performed: unknown) {
        actions.push(performed);
      },
      async releaseActions() {},
    },
    false,
  );

  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickControl(
    { elementId: 'property-control' } as WebdriverIO.Element,
    {
      scrollContainer: { elementId: 'inspector' } as WebdriverIO.Element,
      mustBeAimed: 'takes-focus',
    },
  );

  assert.equal(controlRectReads, 1);
  assert.equal(actions.length, 1);
  assert.equal(
    JSON.stringify(actions[0]).includes('"x":1086'),
    true,
    'the click point is the center of the verified text-field bounds',
  );
});

test('Mac2 refuses to click a control that remains outside the window after scrolling', async () => {
  let performCalls = 0;
  _setGlobal(
    'browser',
    {
      async getWindowRect() {
        return { x: 0, y: 0, width: 1440, height: 900 };
      },
      async getElementRect(elementId: string) {
        if (elementId === 'inspector') {
          return { x: 1044, y: 132, width: 264, height: 704 };
        }
        return { x: 1110, y: 12, width: 142, height: 18 };
      },
      async getElementAttribute() {
        return 'Stuck offscreen control';
      },
      async crystalScrollAccessibleControlIntoView() {},
      async execute() {},
      async performActions() {
        performCalls += 1;
      },
      async releaseActions() {},
    },
    false,
  );

  await assert.rejects(
    createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickControl(
      { elementId: 'stuck-offscreen-control' } as WebdriverIO.Element,
      {
        scrollContainer: { elementId: 'inspector' } as WebdriverIO.Element,
        mustBeAimed: 'takes-focus',
      },
    ),
    /remained outside its scroll container after page-runtime scrolling/i,
  );
  assert.equal(performCalls, 0);
});

test('Mac2 names a control after document scrolling even when XCTest retains its old bounds', async () => {
  let runtimeScrollCalls = 0;
  let clickCalls = 0;
  let performCalls = 0;
  _setGlobal(
    'browser',
    {
      async getElementRect(elementId: string) {
        if (elementId === 'layer-tree') {
          return { x: 136, y: 121, width: 256, height: 388 };
        }
        // Mac2 can retain the pre-scroll AX geometry for this element id even
        // though the page runtime has centered the DOM row.
        return { x: 140, y: 481, width: 248, height: 32 };
      },
      async getElementAttribute() {
        return 'Main component';
      },
      async crystalScrollAccessibleControlIntoView() {
        runtimeScrollCalls += 1;
      },
      async execute(command: string) {
        if (command === 'macos: click') clickCalls += 1;
      },
      async performActions() {
        performCalls += 1;
      },
      async releaseActions() {},
    },
    false,
  );

  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickControl(
    { elementId: 'stale-layer-row' } as WebdriverIO.Element,
    {
      scrollContainer: { elementId: 'layer-tree' } as WebdriverIO.Element,
    },
  );

  assert.equal(runtimeScrollCalls, 1);
  assert.equal(clickCalls, 1);
  assert.equal(performCalls, 0);
});

test('Mac2 still clicks a named control no scroll can bring into the window', async () => {
  // The app's own top bar is not scrollable content: a tab there stays where it
  // is however far the surface under it moves. Refusing it would be refusing a
  // control the user can plainly click, and a named click does not need it in
  // the clickable band: only an aimed one does.
  const executeCalls: string[] = [];
  let performCalls = 0;
  _setGlobal(
    'browser',
    {
      async getWindowRect() {
        return { x: 0, y: 0, width: 1440, height: 900 };
      },
      async getElementRect() {
        return { x: 753, y: 54, width: 139, height: 30 };
      },
      async execute(command: string) {
        executeCalls.push(command);
      },
      async performActions() {
        performCalls += 1;
      },
      async releaseActions() {},
    },
    false,
  );

  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickControl({
    elementId: 'top-bar-tab',
  } as WebdriverIO.Element);

  assert.equal(
    executeCalls.filter((command) => command === 'macos: click').length,
    1,
  );
  assert.equal(performCalls, 0);
});

test('a named Mac2 click is recorded in the action trace', async () => {
  // Failure evidence is the promise the E2E docs make, and a click that reaches
  // the driver without passing the recording boundary leaves the step missing
  // from it entirely, on the one live native profile. It has no coordinates,
  // and saying so is the point: it went to an element, not to a point.
  clearActionTrace();
  const mac = installMacBrowser();

  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickControl({
    elementId: 'named-control',
  } as WebdriverIO.Element);

  const entries = readActionTrace();
  assert.equal(entries.length, 1);
  const entry = entries[0];
  assert.ok(entry !== undefined && !('kind' in entry));
  assert.deepEqual(
    {
      gesture: entry.gesture,
      transport: entry.transport,
      outcome: entry.outcome,
      geometry: entry.geometry,
      sources: entry.sources,
    },
    {
      gesture: 'click',
      transport: 'macos-w3c',
      outcome: 'succeeded',
      geometry: [],
      sources: [],
    },
  );
  assert.deepEqual(mac.performCalls, []);
});

test('Mac2 page-runtime scrolls a control hiding above its container', async () => {
  const scrolledControls: unknown[] = [];
  let rectReads = 0;
  _setGlobal(
    'browser',
    {
      async getElementRect(elementId: string) {
        if (elementId === 'inspector') {
          return { x: 1044, y: 132, width: 264, height: 704 };
        }
        rectReads += 1;
        return rectReads === 1
          ? { x: 1060, y: 40, width: 52, height: 20 }
          : { x: 1060, y: 400, width: 52, height: 20 };
      },
      async getElementAttribute() {
        return 'Above fold control';
      },
      async crystalScrollAccessibleControlIntoView(request: unknown) {
        scrolledControls.push(request);
      },
      async execute() {},
      async performActions() {},
      async releaseActions() {},
    },
    false,
  );

  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickControl(
    { elementId: 'above-fold-control' } as WebdriverIO.Element,
    {
      scrollContainer: { elementId: 'inspector' } as WebdriverIO.Element,
      mustBeAimed: 'takes-focus',
    },
  );

  assert.deepEqual(scrolledControls, [
    { controlName: 'Above fold control', x: 1086, y: 50 },
  ]);
});

test('Mac2 aims at a menu item, which naming does not activate', async () => {
  // Measured on the running app: naming a menu item left the menu open and the
  // item unfired, so a sub-tool was never picked. The caller says WHY it cannot
  // be named, and the mechanism follows from that.
  const executeCalls: string[] = [];
  const performCalls: Array<readonly W3cInputSource[]> = [];
  _setGlobal(
    'browser',
    {
      async getWindowRect() {
        return { x: 0, y: 0, width: 1440, height: 900 };
      },
      async getElementRect() {
        // WebKit can include an open submenu in its trigger row's AX bounds.
        return { x: 676, y: 546, width: 1159, height: 135 };
      },
      async execute(command: string) {
        executeCalls.push(command);
      },
      async performActions(sources: readonly W3cInputSource[]) {
        performCalls.push(sources);
      },
      async releaseActions() {},
    },
    false,
  );

  await createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickControl(
    { elementId: 'rectangle-row' } as WebdriverIO.Element,
    { mustBeAimed: 'menu-item' },
  );

  assert.deepEqual(executeCalls, ['macos: activateApp']);
  assert.deepEqual(performCalls, [
    encodeW3cInputProgram(clickGesture(viewportPoint(688, 558))),
  ]);
});

test('web control activation resolves visual geometry only through its supplied DOM element', async () => {
  const elementId = 'injected-driver-control';
  const visualRect = { x: 10, y: 20, width: 20, height: 10 } as const;
  _setGlobal(
    'browser',
    {
      async getElementRect() {
        throw new Error('global browser geometry must not be read');
      },
      // Scrolling the control into view is asked of the document, not read off
      // it. This answers that request without offering any GEOMETRY, which is
      // the thing this test forbids the global browser to supply.
      async execute() {
        return undefined;
      },
    },
    false,
  );
  const domRectCalls: string[] = [];
  const programs: InputProgram[] = [];
  const driver = {
    async getElementRect() {
      throw new Error('injected driver geometry must not be read');
    },
  } as unknown as WebdriverIO.Browser;
  const element = {
    elementId,
    async scrollIntoView() {},
    async execute(_script: unknown, question?: unknown) {
      if (isPointerAimQuestion(question)) return unobstructedAim(visualRect);
      domRectCalls.push(elementId);
      return JSON.stringify(visualRect);
    },
  } as unknown as WebdriverIO.Element;
  const activation = await createControlActivation(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    {
      driver,
      executeProgram: async (program) => {
        programs.push(program);
      },
    },
  ).prepare(element);

  await activation.activate();

  assert.deepEqual(domRectCalls, []);
  assert.deepEqual(programs, [clickGesture(viewportPoint(20, 25))]);
});

test('appium-touch control activation generically delegates one pointer source and element id to its unchanged binding', async () => {
  const elementId = 'touch-control';
  const bindingCalls: Array<{
    readonly source: Parameters<InputBinding['performControlClick']>[0];
    readonly elementId: string;
  }> = [];
  const binding: InputBinding = {
    async perform() {
      throw new Error('generic control activation must not use perform');
    },
    async performControlClick(source, receivedElementId) {
      bindingCalls.push({ source, elementId: receivedElementId });
    },
  };
  const programCalls: InputProgram[] = [];
  _setGlobal(
    'browser',
    {
      async getElementRect() {
        throw new Error('global browser geometry must not be read');
      },
    },
    false,
  );
  const activation = await createControlActivation(
    IOS_TARGET,
    IOS_APPIUM_PROFILE,
    {
      driver: {
        async getElementRect(receivedElementId: string) {
          assert.equal(receivedElementId, elementId);
          return BOUNDS;
        },
      } as WebdriverIO.Browser,
      executeProgram: async (program) => {
        programCalls.push(program);
      },
      touchBinding: binding,
    },
  ).prepare({ elementId } as WebdriverIO.Element);

  await activation.activate();

  assert.deepEqual(bindingCalls, [
    {
      source: encodeW3cInputProgram(clickGesture(viewportPoint(140, 220)))[0],
      elementId,
    },
  ]);
  assert.deepEqual(programCalls, []);

  const recording = installTouchBrowser();
  await createInput(IOS_TARGET, IOS_APPIUM_PROFILE).clickControl({
    elementId,
  } as WebdriverIO.Element);
  assert.deepEqual(recording.elementRectCalls, [elementId]);
  assert.equal(recording.actionCalls.length, 1);
  assert.deepEqual(recording.performCalls, [1]);
  assert.deepEqual(recording.sequenceTransportCalls, []);
});

test('control activation stays generic and delegates the Mac2 driver command to the transport', () => {
  const activation = readFileSync(
    new URL(
      '../../../../harness/core/input/controlActivation.ts',
      import.meta.url,
    ),
    'utf8',
  );
  assert.doesNotMatch(
    activation,
    /from ["'][^"']*(?:editor|canvas|node|handles?)[^"']*["']|\b(?:editor|canvas|node|handle)\b/i,
  );

  const input = readFileSync(
    new URL('../../../../harness/core/input/input.ts', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(
    input,
    /\b(?:if|switch)\s*\([^)]*target\.(?:id|os)|target\.(?:id|os)\s*(?:===|!==)|\bmobile\b/i,
  );

  for (const file of ['input.ts', 'gesture.ts', 'composer.ts']) {
    const source = readFileSync(
      new URL(`../../../../harness/core/input/${file}`, import.meta.url),
      'utf8',
    );
    assert.doesNotMatch(source, /macos: click/);
  }
  assert.doesNotMatch(activation, /macos: click/);
  const mac2Transport = readFileSync(
    new URL(
      '../../../../harness/core/input/transport/mac2.ts',
      import.meta.url,
    ),
    'utf8',
  );
  assert.match(mac2Transport, /macos: click/);
});

test('appium-touch replays approved single-pointer named gestures unchanged', async () => {
  const recording = installTouchBrowser();
  const input = createInput(IOS_TARGET, IOS_APPIUM_PROFILE);

  await input.clickBounds(BOUNDS);
  await input.dragBoundsBy(BOUNDS, { x: 30, y: 20 });

  assert.equal(recording.performCalls.length, 2);
  assert.equal(recording.actionCalls.length, 2);
});

test('appium-touch rejects multi-source gestures before partial replay', async () => {
  const recording = installTouchBrowser();
  const input = createInput(IOS_TARGET, IOS_APPIUM_PROFILE);

  await assert.rejects(
    input.clickBounds(BOUNDS, { whileHolding: ['Shift'] }),
    assertUnavailableContract('click', (cause) => {
      assert.ok(cause instanceof Error);
      assert.match(cause.message, /exactly one pointer source/i);
    }),
  );
  assert.deepEqual(recording.actionCalls, []);
  assert.deepEqual(recording.performCalls, []);
  assert.deepEqual(recording.sequenceTransportCalls, []);
});

test('appium-touch rejects composer, keyboard, and wheel before partial replay', async () => {
  const recording = installTouchBrowser();
  const input = createInput(IOS_TARGET, IOS_APPIUM_PROFILE);

  await assert.rejects(
    input.sequence().movePointerTo(TARGET).pointerDown().pointerUp().perform(),
    assertUnavailableContract('composed-input', (cause) => {
      assert.ok(cause instanceof Error);
      assert.match(cause.message, /appium-touch.*no program transport/i);
    }),
  );
  await assert.rejects(
    input.keyboard.press('Enter'),
    assertUnavailableContract('keyboard-chord', (cause) => {
      assert.ok(cause instanceof CapabilityUnavailableError);
      assert.equal(cause.capability, 'keyboard');
      assert.equal(cause.targetId, IOS_TARGET.id);
    }),
  );
  await assert.rejects(
    input.keyboard.type('text'),
    assertUnavailableContract('keyboard-type', (cause) => {
      assert.ok(cause instanceof CapabilityUnavailableError);
      assert.equal(cause.capability, 'keyboard');
      assert.equal(cause.targetId, IOS_TARGET.id);
    }),
  );
  await assert.rejects(
    input.wheel(BOUNDS, { deltaY: 120 }),
    assertUnavailableContract('wheel', (cause) => {
      assert.ok(cause instanceof Error);
      assert.match(cause.message, /exactly one pointer source/i);
    }),
  );
  assert.deepEqual(recording.actionCalls, []);
  assert.deepEqual(recording.performCalls, []);
  assert.deepEqual(recording.sequenceTransportCalls, []);
});

test('pinch remains delegated to the existing synchronized multiTouch binding', async () => {
  clearActionTrace();
  const recording = installTouchBrowser();

  await createInput(IOS_TARGET, IOS_APPIUM_PROFILE).pinch(BOUNDS, 2);

  assert.deepEqual(recording.multiActions, [2]);
  assert.equal(recording.performCalls.length, 0);
  assert.deepEqual(readActionTrace(), [
    {
      kind: 'pinch',
      center: { coordinateSpace: 'viewport', x: 140, y: 220 },
      scale: 2,
      outcome: 'succeeded',
    },
  ]);
});

test('sequence tracing snapshots the exact synchronized multi-source request', async () => {
  clearActionTrace();
  const recording = installWebBrowser();

  await createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE)
    .sequence()
    .keyDown('Shift')
    .movePointerTo(TARGET)
    .pointerDown()
    .movePointerTo(TARGET, { x: 0.9, y: 0.9 })
    .pointerUp()
    .keyUp('Shift')
    .perform();

  const sentSources = recording.performCalls[0]?.actions;
  assert.ok(sentSources !== undefined);
  const [entry] = readActionTrace();
  assert.deepEqual(entry, {
    id: 'composed-input',
    gesture: 'sequence',
    transport: 'web-bidi',
    sources: sentSources,
    geometry: [
      { x: 140, y: 220 },
      { x: 172, y: 236 },
    ],
    durationMs: 0,
    heldKeys: ['Shift'],
    outcome: 'succeeded',
  } satisfies InputActionTraceEntry);
  assert.notEqual(
    entry !== undefined && 'sources' in entry ? entry.sources : undefined,
    sentSources,
  );
  assert.equal(Object.isFrozen(entry), true);
  if (entry !== undefined && 'sources' in entry) {
    assert.equal(Object.isFrozen(entry.sources), true);
    assert.equal(Object.isFrozen(entry.sources[0]), true);
    assert.equal(Object.isFrozen(entry.sources[0]?.actions), true);
    assert.equal(Object.isFrozen(entry.sources[0]?.actions[0]), true);
    assert.equal(Object.isFrozen(entry.geometry), true);
    assert.equal(Object.isFrozen(entry.geometry[0]), true);
    assert.equal(Object.isFrozen(entry.heldKeys), true);
    assert.throws(() => {
      (entry.sources[0]?.actions as unknown[]).push({
        type: 'pause',
        duration: 1,
      });
    }, TypeError);
    assert.throws(() => {
      (entry.geometry[0] as { x: number }).x = 999;
    }, TypeError);
    assert.throws(() => {
      (entry.heldKeys as string[]).push('Alt');
    }, TypeError);
  }
});

test('canonical Mac2 W3C tracing preserves the primary perform error and separate cleanup evidence', async () => {
  clearActionTrace();
  const performFailure = new Error('sequence failed');
  const cleanupFailure = new Error('release failed');
  const recording = installMacBrowser({
    performError: performFailure,
    releaseError: cleanupFailure,
  });

  await assert.rejects(
    createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickBounds(BOUNDS),
    (error: unknown) => error === performFailure,
  );

  const canonicalSources = encodeW3cInputProgram(
    clickGesture(viewportPoint(140, 220)),
  );
  const [entry] = readActionTrace();
  assert.deepEqual(entry, {
    id: 'click',
    gesture: 'click',
    transport: 'macos-w3c',
    sources: canonicalSources,
    geometry: [{ x: 140, y: 220 }],
    durationMs: 120,
    heldKeys: [],
    outcome: 'failed',
    error: { name: 'Error', message: 'sequence failed' },
    cleanupError: { name: 'Error', message: 'release failed' },
  } satisfies InputActionTraceEntry);
});

test('native Mac2 modifier tracing keeps the canonical program and never invents cleanup evidence', async () => {
  clearActionTrace();
  const nativeFailure = new Error('native click failed');
  const recording = installMacBrowser({ nativeError: nativeFailure });

  await assert.rejects(
    createInput(MACOS_TARGET, MACOS_MAC2_PROFILE).clickBounds(BOUNDS, {
      whileHolding: ['Shift'],
    }),
    (error: unknown) => error === nativeFailure,
  );

  const canonicalSources = encodeW3cInputProgram(
    clickGesture(viewportPoint(140, 220), { whileHolding: ['Shift'] }),
  );
  const [entry] = readActionTrace();
  assert.deepEqual(entry, {
    id: 'click',
    gesture: 'click',
    transport: 'macos-native-pointer',
    sources: canonicalSources,
    geometry: [{ x: 140, y: 220 }],
    durationMs: 120,
    heldKeys: ['Shift'],
    outcome: 'failed',
    error: { name: 'Error', message: 'native click failed' },
  } satisfies InputActionTraceEntry);
  assert.deepEqual(recording.releaseCalls, []);
});

test('reusing a primary Error does not leak cleanup evidence into a later attempt', async () => {
  clearActionTrace();
  const primary = new Error('reused primary');
  const cleanup = new Error('first cleanup failed');
  installMacBrowser({
    performError: primary,
    releaseErrors: [cleanup, undefined],
  });
  const input = createInput(MACOS_TARGET, MACOS_MAC2_PROFILE);

  await assert.rejects(input.clickBounds(BOUNDS), (error) => error === primary);
  await assert.rejects(input.clickBounds(BOUNDS), (error) => error === primary);

  const entries = readActionTrace();
  assert.equal(entries.length, 2);
  const [first, second] = entries;
  assert.ok(first !== undefined && 'sources' in first);
  assert.ok(second !== undefined && 'sources' in second);
  assert.deepEqual(first.cleanupError, {
    name: 'Error',
    message: 'first cleanup failed',
  });
  assert.equal(second.cleanupError, undefined);
});

function hostileFailureTransport(failure: unknown) {
  return {
    key: 'macos-w3c' as const,
    async perform() {
      throw failure;
    },
  };
}

test('hostile Error diagnostics cannot replace the primary input failure', async () => {
  clearActionTrace();
  const primary = new Error('hidden');
  Object.defineProperties(primary, {
    name: {
      get() {
        throw new Error('hostile name getter');
      },
    },
    message: {
      get() {
        throw new Error('hostile message getter');
      },
    },
  });

  await assert.rejects(
    performInputProgram(
      hostileFailureTransport(primary),
      clickGesture(viewportPoint(20, 30)),
    ),
    (error) => error === primary,
  );

  const [entry] = readActionTrace();
  assert.equal(readActionTrace().length, 1);
  assert.deepEqual(entry?.error, {
    name: 'Error',
    message: '[unavailable]',
  });
});

test('hostile non-Error coercion cannot replace the primary input failure', async () => {
  clearActionTrace();
  const primary = {
    [Symbol.toPrimitive]() {
      throw new Error('hostile coercion');
    },
  };

  await assert.rejects(
    performInputProgram(
      hostileFailureTransport(primary),
      clickGesture(viewportPoint(20, 30)),
    ),
    (error) => error === primary,
  );

  const [entry] = readActionTrace();
  assert.equal(readActionTrace().length, 1);
  assert.deepEqual(entry?.error, {
    name: 'UnknownError',
    message: '[unavailable]',
  });
});

test('hostile prototype inspection preserves the primary failure and cleanup trace', async () => {
  clearActionTrace();
  const prototypeTrap = new Error('hostile prototype inspection');
  const primary = new Proxy(
    {},
    {
      getPrototypeOf() {
        throw prototypeTrap;
      },
    },
  );
  const cleanup = new Error('cleanup failed');
  const transport = {
    key: 'macos-w3c' as const,
    async perform(
      _program: InputProgram,
      attempt?: InputReleaseFailureAttempt,
    ): Promise<void> {
      await performAndReleaseInputActions(
        async () => {
          throw primary;
        },
        async () => {
          throw cleanup;
        },
        attempt,
      );
    },
  };

  let thrown: unknown;
  try {
    await performInputProgram(transport, clickGesture(viewportPoint(20, 30)));
  } catch (error: unknown) {
    thrown = error;
  }

  const entries = readActionTrace();
  const [entry] = entries;
  assert.deepEqual(
    {
      primaryPreserved: thrown === primary,
      traceCount: entries.length,
      error: entry?.error,
      cleanupError:
        entry !== undefined && 'sources' in entry
          ? entry.cleanupError
          : undefined,
    },
    {
      primaryPreserved: true,
      traceCount: 1,
      error: { name: 'UnknownError', message: '[object Object]' },
      cleanupError: { name: 'Error', message: 'cleanup failed' },
    },
  );
});

test('single-pointer fallback rejects a multi-source chord without replaying any source', async () => {
  const performed: W3cPointerInputSource[] = [];
  const binding: InputBinding = {
    async perform(source) {
      performed.push(source);
    },
    async performControlClick() {},
  };

  await assert.rejects(
    performSinglePointerProgram(
      binding,
      clickGesture(viewportPoint(20, 30), { whileHolding: ['Shift'] }),
    ),
    /exactly one pointer source/i,
  );
  assert.deepEqual(performed, []);
  await performSinglePointerProgram(
    binding,
    clickGesture(viewportPoint(20, 30)),
  );
  assert.equal(performed.length, 1);
});

test('relative point defaults to center and remains distinct from viewport coordinates', () => {
  assert.deepEqual(pointInBounds(BOUNDS), viewportPoint(140, 220));
  assert.deepEqual(pointInBounds(BOUNDS, { x: 0.25, y: 0.75 }), {
    coordinateSpace: 'viewport',
    x: 120,
    y: 230,
  });

  if (false) {
    const relative: RelativePoint = { x: 0.5, y: 0.5 };
    // @ts-expect-error Relative points are not protocol viewport points.
    const _viewport: ReturnType<typeof viewportPoint> = relative;
    // @ts-expect-error Viewport points are not relative points.
    const _relative: RelativePoint = viewportPoint(1, 1);
  }
});

test('projected screen bounds allow float32 rounding but reject a visible layout displacement', () => {
  const expected = {
    x: 517.5848693847656,
    y: 416.4083251953125,
    width: 60,
    height: 60,
  };
  assert.equal(
    screenRectMatches({ ...expected, x: 517.5848388671875 }, expected),
    true,
  );
  for (const field of ['x', 'y', 'width', 'height'] as const) {
    assert.equal(
      screenRectMatches(
        { ...expected, [field]: expected[field] + 0.01 },
        expected,
      ),
      false,
    );
    assert.equal(
      screenRectMatches({ ...expected, [field]: NaN }, expected),
      false,
    );
  }
});
