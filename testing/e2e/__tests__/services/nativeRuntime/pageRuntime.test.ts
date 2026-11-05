import { parseOnboardingState } from '../../../services/nativeRuntime/onboardingState.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import {
  parseCanvasPointerReceiptRequest,
  type CanvasPointerReceiptRequest,
} from '../../../services/nativeRuntime/canvasPointerReceipt.ts';

import {
  NATIVE_PAGE_RUNTIME_SCRIPT,
  directEvalPageRuntimeScript,
  parseNativePageRuntimeResult,
} from '../../../services/nativeRuntime/pageRuntime.ts';

test('embedded page runtime is one fixed operation switch with no caller interpolation', () => {
  assert.match(NATIVE_PAGE_RUNTIME_SCRIPT, /arguments\[0\]/);
  assert.match(NATIVE_PAGE_RUNTIME_SCRIPT, /window\.sessionStorage/);
  assert.match(NATIVE_PAGE_RUNTIME_SCRIPT, /window\.location\.reload/);
  assert.match(NATIVE_PAGE_RUNTIME_SCRIPT, /enable-session-storage-faults/);
  assert.match(
    NATIVE_PAGE_RUNTIME_SCRIPT,
    /\[aria-label\],\[aria-labelledby\],\[title\],input,select,textarea,button/,
  );
});

test('direct eval encodes raw storage data instead of interpolating executable text', () => {
  const raw = '</script>"; window.__escaped = false; //';
  const script = directEvalPageRuntimeScript('set-session-storage-item', {
    key: 'sticky-text',
    value: raw,
  });

  assert.match(script, /JSON\.parse\(atob\(/);
  assert.doesNotMatch(script, /window\.__escaped/);
  assert.match(script, /set-session-storage-item/);
});

test('direct eval keeps accessible control activation data-only', () => {
  const unsafeName = 'Prepare "scenario"; window.__escaped = false';
  const script = directEvalPageRuntimeScript('activate-accessible-control', {
    controlName: unsafeName,
    textInput: null,
  });

  assert.match(script, /JSON\.parse\(atob\(/);
  assert.doesNotMatch(script, /window\.__escaped/);
  assert.match(script, /activate-accessible-control/);
});

test('page runtime parses exact results per operation', () => {
  assert.deepEqual(
    parseNativePageRuntimeResult('document-identity', {
      kind: 'document-identity',
      id: 'document-1',
    }),
    { kind: 'document-identity', id: 'document-1' },
  );
  assert.deepEqual(
    parseNativePageRuntimeResult('reload-main-webview', {
      kind: 'reload-scheduled',
    }),
    { kind: 'reload-scheduled' },
  );
  assert.deepEqual(
    parseNativePageRuntimeResult('get-session-storage-item', {
      kind: 'session-storage-value',
      key: 'sticky-text',
      value: null,
    }),
    { kind: 'session-storage-value', key: 'sticky-text', value: null },
  );
  assert.deepEqual(
    parseNativePageRuntimeResult('enable-session-storage-faults', {
      kind: 'session-storage-faults',
      read: true,
      write: false,
    }),
    {
      kind: 'session-storage-faults',
      read: true,
      write: false,
    },
  );
  assert.deepEqual(
    parseNativePageRuntimeResult('activate-accessible-control', {
      kind: 'accessible-control-activated',
      controlName: 'Prepare E2E scenario: empty',
    }),
    {
      kind: 'accessible-control-activated',
      controlName: 'Prepare E2E scenario: empty',
    },
  );
  assert.deepEqual(
    parseNativePageRuntimeResult('scroll-accessible-control-into-view', {
      kind: 'accessible-control-scrolled',
      controlName: 'Effect 1 details',
    }),
    {
      kind: 'accessible-control-scrolled',
      controlName: 'Effect 1 details',
    },
  );
  assert.deepEqual(
    parseNativePageRuntimeResult('read-accessible-control-value', {
      kind: 'accessible-control-value',
      controlName: 'Font family',
      value: 'Inter',
    }),
    {
      kind: 'accessible-control-value',
      controlName: 'Font family',
      value: 'Inter',
    },
  );
});

test('page runtime rejects cross-operation, inexact, and malformed results', () => {
  for (const value of [
    null,
    { kind: 'reload-scheduled', extra: true },
    { kind: 'session-storage-value', key: 'sticky-text', value: 16 },
    { kind: 'session-storage-faults', read: true, write: 'no' },
  ]) {
    assert.throws(
      () => parseNativePageRuntimeResult('reload-main-webview', value),
      /native page runtime/i,
    );
  }
});

test('named native value reads preserve live values, then checkbox and pressed semantics', () => {
  class Control {
    constructor(
      public value: string,
      public pressed: string | null,
    ) {}
    getAttribute(name: string) {
      if (name === 'aria-label') return 'Property under test';
      if (name === 'aria-pressed') return this.pressed;
      if (name === 'value') return 'stale HTML attribute';
      return null;
    }
  }
  class Checkbox extends Control {
    readonly type = 'checkbox';
    checked = false;
  }
  const checkbox = new Checkbox('on', null);
  const toggle = new Control('', 'false');
  for (const [control, expected, nextValue, nextExpected] of [
    [
      new Control('selected', 'true'),
      'selected',
      'not-selected',
      'not-selected',
    ],
    [
      new Control('Drop Shadow', 'false'),
      'Drop Shadow',
      'Inner Shadow',
      'Inner Shadow',
    ],
    [new Control('0', null), '0', 'false', 'false'],
    [toggle, 'false', '', 'true'],
    [checkbox, 'false', 'on', 'true'],
  ] as const) {
    const read = () => {
      const raw = runInNewContext(
        `(function () { ${NATIVE_PAGE_RUNTIME_SCRIPT} }).apply(null, request)`,
        {
          request: [
            'read-accessible-control-value',
            { controlName: 'Property under test' },
          ],
          window: {
            sessionStorage: {},
            performance: { timeOrigin: 1 },
            crypto: { randomUUID: () => 'document' },
          },
          document: { querySelectorAll: () => [control] },
          HTMLInputElement: Checkbox,
          HTMLButtonElement: Control,
        },
      );
      const result = parseNativePageRuntimeResult(
        'read-accessible-control-value',
        raw,
      );
      assert.equal(result.kind, 'accessible-control-value');
      if (result.kind !== 'accessible-control-value')
        assert.fail('expected a named value read');
      assert.equal(result.controlName, 'Property under test');
      return result.value;
    };
    assert.equal(read(), expected);
    control.value = nextValue;
    if (control === checkbox) checkbox.checked = true;
    if (control === toggle) toggle.pressed = 'true';
    assert.equal(read(), nextExpected);
  }
});

test('public canvas pointer receipt waits for trusted delivery and retires its listeners', async () => {
  type Input = {
    type: string;
    isTrusted: boolean;
    timeStamp: number;
    button: number;
    clientX: number;
    clientY: number;
  };
  const listeners = new Map<string, Set<(event: Input) => void>>();
  const timers = new Map<number, () => void>();
  const microtasks: Array<() => void> = [];
  let nextTimer = 0;
  class Canvas {
    closest(selector: string) {
      assert.equal(selector, '[data-canvas-view="main-canvas"]');
      return this;
    }
  }
  const canvas = new Canvas();
  let hit: Canvas | null = canvas;
  const window = {
    crypto: { randomUUID: () => 'physical-receipt' },
    performance: { now: () => 100 },
    addEventListener(type: string, callback: (event: Input) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(callback);
    },
    removeEventListener(type: string, callback: (event: Input) => void) {
      listeners.get(type)?.delete(callback);
    },
    setTimeout(callback: () => void, duration: number) {
      assert.equal(
        duration,
        22000,
        'deadline includes the declared 12-second gesture',
      );
      timers.set(++nextTimer, callback);
      return nextTimer;
    },
    clearTimeout(id: number) {
      timers.delete(id);
    },
  };
  const request = {
    phase: 'begin',
    durationMs: 12000,
    screenRect: { x: 100, y: 80, width: 800, height: 600 },
    steps: [
      { phase: 'pointerdown', button: 0, x: 110, y: 100 },
      { phase: 'pointerup', button: 0, x: 130, y: 120 },
    ],
  } satisfies CanvasPointerReceiptRequest;
  const execute = async (payload: CanvasPointerReceiptRequest) =>
    parseNativePageRuntimeResult(
      'canvas-pointer-receipt',
      await runInNewContext(
        `(function () { ${NATIVE_PAGE_RUNTIME_SCRIPT} }).apply(null, request)`,
        {
          request: [
            'canvas-pointer-receipt',
            parseCanvasPointerReceiptRequest(payload),
          ],
          window,
          document: {
            querySelectorAll(selector: string) {
              assert.equal(
                selector,
                '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"]',
              );
              return [
                {
                  getBoundingClientRect: () => ({
                    left: 0,
                    top: 0,
                    width: 800,
                    height: 600,
                  }),
                },
              ];
            },
            elementFromPoint(x: number, y: number) {
              assert.deepEqual([x, y], [10, 20]);
              return hit;
            },
          },
          HTMLCanvasElement: Canvas,
          queueMicrotask: (callback: () => void) => microtasks.push(callback),
        },
      ),
    );
  const begin = async () => {
    const result = await execute(request);
    if (
      result.kind !== 'canvas-pointer-receipt' ||
      result.status !== 'armed' ||
      result.token === null
    )
      assert.fail('expected an armed physical receipt');
    return result.token;
  };
  // This unit calls the real installed passive observer; native trusted delivery is an E2E responsibility.
  const deliver = (type: string, overrides: Partial<Input> = {}) => {
    const event = {
      type,
      isTrusted: true,
      timeStamp: 101,
      button: 0,
      clientX: type === 'pointerdown' ? 10 : 30,
      clientY: type === 'pointerdown' ? 20 : 40,
      ...overrides,
    };
    for (const listener of [...(listeners.get(type) ?? [])]) listener(event);
  };
  const flush = async () => {
    while (microtasks.length) microtasks.shift()!();
    await Promise.resolve();
  };
  const clean = () => {
    assert.equal(
      [...listeners.values()].reduce((count, set) => count + set.size, 0),
      0,
    );
    assert.equal(timers.size, 0);
  };
  let token = await begin();
  let completed = false;
  const waiting = execute({ phase: 'wait', token }).then((result) => {
    completed = true;
    return result;
  });
  for (const invalid of [
    { isTrusted: false },
    { timeStamp: 99 },
    { button: 2 },
    { clientX: 12 },
  ]) {
    deliver('pointerdown', invalid);
    deliver('pointerup');
    await flush();
    assert.equal(
      completed,
      false,
      'a different or untrusted input cannot acknowledge the click',
    );
  }
  deliver('pointerdown');
  deliver('pointerup', { clientX: 32 });
  await flush();
  assert.equal(completed, false, 'the terminal coordinate must match too');
  deliver('pointerup');
  assert.equal(completed, false, 'capture is not yet post-handler completion');
  await flush();
  const result = await waiting;
  assert.equal(result.kind, 'canvas-pointer-receipt');
  if (result.kind !== 'canvas-pointer-receipt')
    assert.fail('expected receipt result');
  assert.equal(result.status, 'complete');
  clean();
  for (const ending of ['cancel', 'timeout', 'pagehide'] as const) {
    token = await begin();
    if (ending === 'cancel') await execute({ phase: 'cancel', token });
    else {
      const failed = assert.rejects(
        execute({ phase: 'wait', token }),
        ending === 'timeout' ? /timed out/ : /retired/,
      );
      if (ending === 'timeout') {
        const timer = timers.entries().next().value;
        assert.ok(timer);
        timers.delete(timer[0]);
        timer[1]();
      } else deliver('pagehide');
      await failed;
    }
    clean();
  }
  hit = null;
  const skipped = await execute(request);
  assert.equal(skipped.kind, 'canvas-pointer-receipt');
  if (skipped.kind !== 'canvas-pointer-receipt')
    assert.fail('expected skipped receipt');
  assert.equal(skipped.status, 'skipped');
  clean();
});

test('native onboarding observation executes the same settled public state logic without page driver execution', async () => {
  const question = 'Question 1: What will you create?';
  let heading = 'What will you create?';
  let enabled = true;
  let hit: unknown;
  let dashboard = false;
  let skipY = 10;
  let scrolls = 0;
  const form = {
    querySelectorAll(selector: string) {
      if (selector === 'button') return [button];
      assert.equal(selector, 'fieldset:not([inert])');
      return [{ querySelector: () => ({ textContent: heading }) }];
    },
  };
  const button = {
    textContent: 'Skip',
    isConnected: true,
    parentElement: form,
    getBoundingClientRect: () => ({
      x: 10,
      y: skipY,
      width: 80,
      height: 30,
      bottom: skipY + 30,
    }),
    scrollIntoView() {
      scrolls++;
      skipY = 10;
    },
    matches: () => enabled,
    contains: () => false,
  };
  hit = button;
  const observe = async () =>
    parseOnboardingState(
      await runInNewContext(
        `(function () { ${NATIVE_PAGE_RUNTIME_SCRIPT} }).apply(null, request)`,
        {
          request: ['onboarding-state', {}],
          innerHeight: 500,
          requestAnimationFrame: (callback: () => void) => callback(),
          document: {
            querySelector(selector: string) {
              if (selector.includes('Dashboard navigation'))
                return dashboard ? { getClientRects: () => [{}] } : null;
              if (selector.includes('Onboarding progress'))
                return { getAttribute: () => question };
              assert.equal(selector, 'form[aria-label="Account onboarding"]');
              return form;
            },
            elementFromPoint: () => hit,
          },
        },
      ),
    );
  assert.equal((await observe()).kind, 'onboarding-state');
  assert.deepEqual(await observe(), {
    kind: 'onboarding-state',
    dashboard: false,
    question,
    skipReady: true,
    skipNeedsScroll: false,
  });
  heading = 'Previous exiting question';
  assert.equal((await observe()).skipReady, false);
  heading = 'What will you create?';
  enabled = false;
  assert.equal((await observe()).skipReady, false);
  enabled = true;
  hit = {};
  assert.equal((await observe()).skipReady, false);
  hit = button;
  skipY = 600;
  assert.equal((await observe()).skipReady, false);
  assert.equal((await observe()).skipNeedsScroll, true);
  assert.equal(
    skipY,
    600,
    'observing an offscreen Skip must preserve scroll position',
  );
  assert.equal(scrolls, 0, 'only an explicit action may scroll onboarding');
  dashboard = true;
  assert.deepEqual(await observe(), {
    kind: 'onboarding-state',
    dashboard: true,
    question: null,
    skipReady: false,
    skipNeedsScroll: false,
  });
  assert.throws(() =>
    parseNativePageRuntimeResult('onboarding-state', {
      kind: 'onboarding-state',
      dashboard: true,
      question: null,
      skipReady: true,
      skipNeedsScroll: false,
    }),
  );
});
