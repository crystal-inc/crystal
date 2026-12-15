import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { browser, _setGlobal } from '@wdio/globals';

import { encodeNativePointerProgram } from '../../../../harness/core/input/encoding/nativePointer.ts';
import {
  clickGesture,
  rightClickGesture,
} from '../../../../harness/core/input/gesture.ts';
import { encodeW3cInputProgram } from '../../../../harness/core/input/encoding/w3c.ts';
import { createInput } from '../../../../harness/core/input/input.ts';
import { viewportPoint } from '../../../../harness/core/input/program.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../../harness/core/runtime/automationProfile.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../../harness/core/runtime/target.ts';
import {
  NATIVE_POINTER_PROTOCOL_VERSION,
  type NativePerformSuccess,
  type NativePointerProgramRequest,
} from '../../../../services/nativeRuntime/pointerProtocol.ts';
import { createControlActivation } from '../../../../harness/core/input/controlActivation.ts';
import { KEYBOARD_FOCUS_TARGET_QUESTION } from '../../../../harness/core/input/controlKeyboardFocus.ts';
import { isPointerAimQuestion, unobstructedAim } from './_fakeInput.ts';

test('embedded control activation uses the transformed DOM rect for its ordinary native click', async () => {
  const layoutRect = { x: 10, y: 20, width: 80, height: 40 } as const;
  const visualRect = { x: 20, y: 30, width: 88, height: 44 } as const;
  const rectCalls: string[] = [];
  const domRectCalls: string[] = [];
  const scrollCalls: unknown[] = [];
  const nativeRequests: unknown[] = [];
  const w3cCalls: unknown[] = [];
  const macosClickCalls: unknown[] = [];
  const elementClickCalls: number[] = [];
  _setGlobal(
    'browser',
    {
      async crystalActivateMainWindow() {},
      async getElementRect(elementId: string) {
        rectCalls.push(elementId);
        return layoutRect;
      },
      async crystalPerformNativePointer(
        request: NativePointerProgramRequest,
      ): Promise<NativePerformSuccess> {
        nativeRequests.push(request);
        return {
          status: 'success',
          protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
          command: 'perform',
          programId: request.programId,
          executedEventCount: 3,
          elapsedDurationMs: 0,
          finalPointerState: {
            position: { x: 50, y: 40 },
            pressedButtons: [],
            pressedModifiers: [],
            pressedKeys: [],
          },
          nativeDispatchLog: [],
        };
      },
      async performActions(sources: unknown) {
        w3cCalls.push(sources);
      },
      async releaseActions() {
        w3cCalls.push('release');
      },
      // One `execute` channel, two callers. A macOS click arrives as a NAMED
      // command with parameters; a scroll arrives as a FUNCTION plus the node
      // and the block it wants. Telling them apart by the first argument's type
      // is what lets this fake answer both without either seeing the other's
      // traffic.
      async execute(command: unknown, ...parameters: unknown[]) {
        if (typeof command === 'function') {
          scrollCalls.push(parameters[parameters.length - 1]);
          return undefined;
        }
        macosClickCalls.push({ command, parameters: parameters[0] });
        return undefined;
      },
    },
    false,
  );
  const element = {
    elementId: 'embedded-toolbar-control',
    async waitForStable() {},
    async execute(_script: unknown, question?: unknown) {
      if (isPointerAimQuestion(question)) return unobstructedAim(visualRect);
      domRectCalls.push('embedded-toolbar-control');
      return JSON.stringify(visualRect);
    },
    async click() {
      elementClickCalls.push(1);
    },
  };

  await createInput(MACOS_TARGET, MACOS_EMBEDDED_PROFILE).clickControl(element);

  assert.deepEqual(rectCalls, []);
  assert.deepEqual(scrollCalls, ['nearest']);
  assert.deepEqual(domRectCalls, []);
  assert.deepEqual(nativeRequests, [
    encodeNativePointerProgram(clickGesture(viewportPoint(64, 52))),
  ]);
  assert.deepEqual(w3cCalls, []);
  assert.deepEqual(macosClickCalls, []);
  assert.deepEqual(elementClickCalls, []);
});

/**
 * A right-click is not a variant of a click here. It is the same PROMISE
 * about where the pointer lands, kept for the other button. The two tests
 * below are the two halves of that promise: the press is aimed at the
 * control's own point, and a point that is not the control's is refused
 * rather than pressed.
 *
 * They exist because the bug they describe had no symptom. A rectangle
 * measured out of a scrolling list stays a valid rectangle after the list
 * moves, so a right-click at one landed 336px below the window and the only
 * thing anyone saw was a context menu that never opened.
 */
function fakeWebInputBrowser(
  performed: unknown[],
  scrollCalls: unknown[] = [],
) {
  return {
    isBidi: true,
    async browsingContextGetTree() {
      return { contexts: [{ context: 'top-level-context' }] };
    },
    async inputPerformActions(parameters: { readonly actions: unknown }) {
      performed.push(parameters.actions);
    },
    async inputReleaseActions() {},
    // Scrolling a control into view is a question for the DOCUMENT, not a
    // wheel gesture; see `scrollControlIntoView`. The block it asks for is
    // the last argument.
    async execute(_fn: unknown, ...args: unknown[]) {
      scrollCalls.push(args[args.length - 1]);
      return undefined;
    },
  };
}

function fakeWebControl(
  bounds: Readonly<{ x: number; y: number; width: number; height: number }>,
  aim: string,
): WebdriverIO.Element {
  return {
    elementId: 'token-chip',
    async execute(_script: unknown, question?: unknown) {
      if (isPointerAimQuestion(question)) return aim;
      return JSON.stringify(bounds);
    },
  } as unknown as WebdriverIO.Element;
}

test('a right-clicked control is scrolled into reach and pressed at its own point', async () => {
  const performed: unknown[] = [];
  const scrollCalls: unknown[] = [];
  _setGlobal('browser', fakeWebInputBrowser(performed, scrollCalls), false);

  await createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE).rightClickControl(
    fakeWebControl(
      { x: 40, y: 300, width: 80, height: 24 },
      unobstructedAim({ x: 40, y: 300, width: 80, height: 24 }),
    ),
  );

  assert.deepEqual(scrollCalls, ['nearest']);
  assert.deepEqual(performed, [
    encodeW3cInputProgram(rightClickGesture(viewportPoint(80, 312))),
  ]);
});

test('a right-click at a point the control does not own is refused, naming what is there', async () => {
  const performed: unknown[] = [];
  const scrollCalls: unknown[] = [];
  // Faithful to WDIO: the condition is polled and exhausting the attempts
  // throws the caller's own timeout message.
  const pollingBrowser = {
    ...fakeWebInputBrowser(performed, scrollCalls),
    async waitUntil(
      condition: () => Promise<boolean>,
      options: { readonly timeoutMsg: string },
    ) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (await condition()) return true;
      }
      throw new Error(options.timeoutMsg);
    },
  };
  _setGlobal('browser', pollingBrowser, false);
  const covered = JSON.stringify({
    point: { x: 80, y: 1056 },
    rect: { x: 40, y: 1044, width: 80, height: 24 },
    viewport: { width: 1200, height: 720 },
    hit: null,
  });

  await assert.rejects(
    createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE).rightClickControl(
      fakeWebControl({ x: 40, y: 1044, width: 80, height: 24 }, covered),
    ),
    /last observed: .*nothing at point .*outside the window/s,
  );
  assert.deepEqual(performed, []);
});

for (const [target, profile, nextKey] of [
  [MACOS_TARGET, MACOS_EMBEDDED_PROFILE, 'Alt'],
  [WEB_TARGET, WEB_CHROMIUM_PROFILE, 'Tab'],
] as const) {
  for (const [trapped, startIndex] of [
    [false, 0],
    [false, 3],
    [true, 0],
  ] as const) {
    test(`${profile.id} fully covered editable field ${trapped ? 'reports a keyboard focus trap' : 'takes exact focus through native keys'}, start=${startIndex}`, async () => {
      let activeIndex: number = startIndex;
      const performed: unknown[] = [];
      const driver = {
        async crystalActivateMainWindow() {},
        async execute(_script: unknown, ...args: unknown[]) {
          if (typeof args[0] !== 'object') return;
          return {
            focused: activeIndex === 2,
            count: 4,
            targetIndex: 2,
            activeIndex,
          };
        },
        async waitUntil(
          condition: () => Promise<boolean>,
          options: { timeoutMsg: string },
        ) {
          for (let step = 0; step < 3; step++)
            if (await condition()) return true;
          throw new Error(options.timeoutMsg);
        },
      };
      _setGlobal('browser', driver, false);
      const field = {
        elementId: 'covered-field',
        async waitForStable() {},
        async execute(_script: unknown, question?: unknown) {
          if (question === KEYBOARD_FOCUS_TARGET_QUESTION) return true;
          if (isPointerAimQuestion(question))
            return JSON.stringify({
              point: { x: 1098, y: 400 },
              rect: { x: 1066, y: 391, width: 64, height: 18 },
              viewport: { width: 1200, height: 800 },
              hit: '<span>',
            });
          return JSON.stringify({ x: 1066, y: 391, width: 64, height: 18 });
        },
      };
      const activation = createControlActivation(target, profile, {
        driver: browser,
        async executeProgram(program) {
          performed.push(program);
          const actions = program.ticks.flatMap((t) => t.actions);
          assert.ok(actions.every((a) => a.device === 'key'));
          assert.ok(
            actions.some(
              (a) =>
                a.type === 'keyDown' &&
                a.kind === 'physicalKey' &&
                a.key === nextKey,
            ),
          );
          if (profile === WEB_CHROMIUM_PROFILE)
            assert.ok(
              !actions.some(
                (a) =>
                  a.type === 'keyDown' &&
                  a.kind === 'physicalKey' &&
                  a.key === 'Alt',
              ),
            );
          const backward = actions.some(
            (a) =>
              a.type === 'keyDown' &&
              a.kind === 'physicalKey' &&
              a.key === 'Shift',
          );
          if (!trapped)
            activeIndex = (activeIndex + (backward ? -1 : 1) + 4) % 4;
        },
      });
      const action = activation
        .prepare(field, { mustBeAimed: 'takes-focus' })
        .then((a) => a.activate());
      if (trapped) {
        await assert.rejects(action, /Keyboard navigation did not focus/);
        assert.equal(performed.length, 5);
      } else {
        await action;
        assert.equal(activeIndex, 2);
        assert.equal(performed.length, startIndex === 3 ? 1 : 2);
      }
    });
  }
}

for (const inactive of [false, true]) {
  test(`a native point click waits for the final position in a ${inactive ? 'covered' : 'visible'} window`, async () => {
    let active = false;
    let moving = true;
    let rectReads = 0;
    const requests: NativePointerProgramRequest[] = [];
    const control = {
      localName: 'button',
      closest: () => null,
      contains: (hit: unknown) => hit === control,
      getAttribute: () => 'Shapes menu',
      getBoundingClientRect: () => {
        rectReads++;
        return { x: moving ? 10 : 100, y: 20, width: 80, height: 40 };
      },
    };
    _setGlobal(
      'browser',
      {
        async execute() {},
        async waitUntil(check: () => Promise<boolean>) {
          assert.equal(inactive, true);
          moving = false;
          assert.equal(await check(), false);
          assert.equal(await check(), true);
        },
        async crystalActivateMainWindow() {
          active = true;
        },
        async crystalPerformNativePointer(
          request: NativePointerProgramRequest,
        ): Promise<NativePerformSuccess> {
          assert.equal(
            moving,
            false,
            'a successful hit check during movement must not authorize the click',
          );
          requests.push(request);
          return {
            status: 'success',
            protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
            command: 'perform',
            programId: request.programId,
            executedEventCount: 3,
            elapsedDurationMs: 0,
            nativeDispatchLog: [],
            finalPointerState: {
              position: { x: 140, y: 40 },
              pressedButtons: [],
              pressedModifiers: [],
              pressedKeys: [],
            },
          };
        },
      },
      false,
    );
    const element = {
      elementId: 'moving-control',
      async waitForStable() {
        assert.equal(
          active,
          true,
          'layout cannot be observed in an inactive native window',
        );
        if (inactive)
          throw new Error('You are checking for animations on an inactive tab');
        moving = false;
      },
      async execute(script: unknown, question?: unknown, relative?: unknown) {
        assert.equal(typeof script, 'function');
        return runInNewContext(
          `(${String(script)})(control, question, relative)`,
          {
            control,
            question,
            relative,
            window: { innerWidth: 1200, innerHeight: 800 },
            document: { elementFromPoint: () => control },
          },
        );
      },
    };
    await createInput(MACOS_TARGET, MACOS_EMBEDDED_PROFILE).clickControl(
      element,
    );
    assert.equal(
      rectReads,
      inactive ? 4 : 1,
      'the hit-tested rect supplies the actual point without a second geometry read',
    );
    assert.deepEqual(requests, [
      encodeNativePointerProgram(clickGesture(viewportPoint(140, 40))),
    ]);
  });
}

for (const [target, profile, coveredCenter] of [
  [WEB_TARGET, WEB_CHROMIUM_PROFILE, false],
  [MACOS_TARGET, MACOS_EMBEDDED_PROFILE, false],
  [WEB_TARGET, WEB_CHROMIUM_PROFILE, true],
] as const) {
  test(`${profile.id} hit-tests the exact integer input point from fractional DOM bounds${coveredCenter ? ' and rejects its covered center' : ''}`, async () => {
    const bounds = { x: 10.25, y: 20.75, width: 80.5, height: 39.5 };
    const hitPoints: { x: number; y: number }[] = [];
    const programs: unknown[] = [];
    let rectReads = 0;
    const control = {
      localName: 'button',
      closest: () => null,
      contains: (hit: unknown) => hit === control,
      getAttribute: () => 'Fractional control',
      getBoundingClientRect: () => {
        rectReads++;
        return bounds;
      },
    };
    const cover = { localName: 'span', getAttribute: () => null };
    _setGlobal(
      'browser',
      {
        async execute() {},
        async crystalActivateMainWindow() {},
      },
      false,
    );
    const element = {
      elementId: 'fractional-control',
      async waitForStable() {},
      async execute(script: unknown, question?: unknown, relative?: unknown) {
        return runInNewContext(
          `(${String(script)})(control, question, relative)`,
          {
            control,
            question,
            relative,
            window: { innerWidth: 1200, innerHeight: 800 },
            document: {
              elementFromPoint(x: number, y: number) {
                hitPoints.push({ x, y });
                return coveredCenter && x === 51 && y === 41 ? cover : control;
              },
            },
          },
        );
      },
    };
    const activation = await createControlActivation(target, profile, {
      driver: browser,
      async executeProgram(program) {
        programs.push(program);
      },
    }).prepare(element);
    await activation.activate();
    const expectedPoints = coveredCenter
      ? [
          { x: 51, y: 41 },
          { x: 30, y: 41 },
        ]
      : [{ x: 51, y: 41 }];
    assert.deepEqual(hitPoints, expectedPoints);
    assert.equal(rectReads, expectedPoints.length);
    const point = expectedPoints.at(-1)!;
    assert.deepEqual(programs, [clickGesture(viewportPoint(point.x, point.y))]);
  });
}

for (const [target, profile] of [
  [WEB_TARGET, WEB_CHROMIUM_PROFILE],
  [MACOS_TARGET, MACOS_EMBEDDED_PROFILE],
] as const) {
  for (const activationOptions of [
    { mustBeAimed: 'menu-item' },
    { mustBeAimed: 'requires-pointer-event' },
    { mustBeAimed: 'takes-focus', button: 'secondary' },
    { mustBeAimed: 'takes-focus', whileHolding: ['Shift'] },
  ] as const) {
    test(`${profile.id} preserves strict covered pointer rejection for ${JSON.stringify(activationOptions)}`, async () => {
      const performed: unknown[] = [];
      _setGlobal(
        'browser',
        {
          async crystalActivateMainWindow() {},
          async execute() {},
          async waitUntil(
            condition: () => Promise<boolean>,
            options: { timeoutMsg: string },
          ) {
            for (let n = 0; n < 2; n++) if (await condition()) return true;
            throw new Error(options.timeoutMsg);
          },
        },
        false,
      );
      const field = {
        elementId: 'covered-input',
        async waitForStable() {},
        async execute(_script: unknown, question?: unknown) {
          if (question === KEYBOARD_FOCUS_TARGET_QUESTION)
            throw new Error('This activation must not attempt keyboard focus');
          return JSON.stringify({
            point: { x: 50, y: 40 },
            rect: { x: 10, y: 20, width: 80, height: 40 },
            viewport: { width: 1200, height: 800 },
            hit: '<span>',
          });
        },
      };
      const activation = createControlActivation(target, profile, {
        driver: browser,
        async executeProgram(p) {
          performed.push(p);
        },
      });
      await assert.rejects(
        activation.prepare(field, activationOptions).then((a) => a.activate()),
        /span.*painted over/,
      );
      assert.deepEqual(performed, []);
    });
  }
}

for (const [target, profile] of [
  [WEB_TARGET, WEB_CHROMIUM_PROFILE],
  [MACOS_TARGET, MACOS_EMBEDDED_PROFILE],
] as const) {
  test(`${profile.id} waits for semantic availability after activation before its sole pointer click`, async () => {
    let unavailable = profile === WEB_CHROMIUM_PROFILE;
    let activated = profile === WEB_CHROMIUM_PROFILE;
    const programs: unknown[] = [];
    const domControl = {
      localName: 'button',
      closest: () => (unavailable ? {} : null),
      contains: (hit: unknown) => hit === domControl,
      getAttribute: () => null,
      getBoundingClientRect: () => ({
        x: unavailable ? 10 : 100,
        y: 20,
        width: 80,
        height: 40,
      }),
    };
    const element = {
      elementId: 'refreshing-action',
      async waitForStable() {
        assert.equal(activated, true);
      },
      async execute(script: unknown, question?: unknown, relative?: unknown) {
        return runInNewContext(
          `(${String(script)})(control, question, relative)`,
          {
            control: domControl,
            question,
            relative,
            window: { innerWidth: 1200, innerHeight: 800 },
            document: { elementFromPoint: () => domControl },
          },
        );
      },
    };
    _setGlobal(
      'browser',
      {
        async execute() {},
        async crystalActivateMainWindow() {
          activated = true;
          unavailable = true;
        },
        async waitUntil(check: () => Promise<boolean>) {
          assert.equal(
            await check(),
            false,
            'hit testing must not authorize an unavailable action',
          );
          unavailable = false;
          assert.equal(await check(), true);
        },
      },
      false,
    );
    const activation = await createControlActivation(target, profile, {
      driver: browser,
      async executeProgram(program) {
        assert.equal(
          unavailable,
          false,
          'semantic readiness must survive window activation',
        );
        programs.push(program);
      },
    }).prepare(element);
    await activation.activate();
    assert.equal(programs.length, 1);
    assert.deepEqual(programs, [clickGesture(viewportPoint(140, 40))]);
  });
}

for (const [target, profile] of [
  [WEB_TARGET, WEB_CHROMIUM_PROFILE],
  [MACOS_TARGET, MACOS_EMBEDDED_PROFILE],
] as const) {
  test(`${profile.id} refuses a permanently unavailable control without pointer or keyboard input`, async () => {
    let performed = 0;
    const control = {
      localName: 'input',
      closest: (selector: string) => {
        assert.equal(selector, ':disabled, [aria-disabled="true"]');
        return {};
      },
      contains: (hit: unknown) => hit === control,
      getAttribute: () => null,
      getBoundingClientRect: () => ({ x: 100, y: 20, width: 80, height: 40 }),
    };
    const element = {
      elementId: 'unavailable-field',
      async waitForStable() {},
      async execute(script: unknown, question?: unknown, relative?: unknown) {
        assert.notEqual(
          question,
          KEYBOARD_FOCUS_TARGET_QUESTION,
          'keyboard fallback cannot bypass unavailable authority',
        );
        return runInNewContext(
          `(${String(script)})(control, question, relative)`,
          {
            control,
            question,
            relative,
            window: { innerWidth: 1200, innerHeight: 800 },
            document: { elementFromPoint: () => control },
          },
        );
      },
    };
    _setGlobal(
      'browser',
      {
        async execute() {},
        async crystalActivateMainWindow() {},
        async waitUntil(
          check: () => Promise<boolean>,
          options: { timeoutMsg: string },
        ) {
          assert.equal(await check(), false);
          throw new Error(options.timeoutMsg);
        },
      },
      false,
    );
    await assert.rejects(
      createControlActivation(target, profile, {
        driver: browser,
        async executeProgram() {
          performed++;
        },
      })
        .prepare(element, { mustBeAimed: 'takes-focus' })
        .then((activation) => activation.activate()),
      /semantically unavailable/,
    );
    assert.equal(performed, 0);
  });
}
