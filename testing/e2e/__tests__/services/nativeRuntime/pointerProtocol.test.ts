import assert from 'node:assert/strict';
import test from 'node:test';

import {
  NATIVE_POINTER_ERROR_CODES,
  NATIVE_POINTER_PROTOCOL_VERSION,
  parseNativePointerCapabilities,
  parseNativePointerError,
  parseNativePerformSuccess,
  parseNativePointerProgramRequest,
  parseNativeReleaseSuccess,
  type NativeClearedPointerState,
} from '../../../services/nativeRuntime/pointerProtocol.ts';

const pointerState = {
  position: { x: 120, y: 80 },
  pressedButtons: [],
  pressedModifiers: [],
  pressedKeys: [],
};

const request = {
  protocolVersion: 5,
  coordinateSpace: 'viewport-css-pixels',
  programId: 'create-rectangle',
  ticks: [
    {
      durationMs: 120,
      actions: [{ type: 'pointerMove', x: 120, y: 80 }],
    },
    {
      durationMs: 0,
      actions: [{ type: 'pointerDown', button: 'primary' }],
    },
    {
      durationMs: 40,
      actions: [],
    },
    {
      durationMs: 0,
      actions: [{ type: 'pointerUp', button: 'primary' }],
    },
  ],
};

test('locks protocol version and the stable native error vocabulary', () => {
  assert.equal(NATIVE_POINTER_PROTOCOL_VERSION, 5);
  assert.deepEqual(NATIVE_POINTER_ERROR_CODES, [
    'version-mismatch',
    'unsupported-capability',
    'invalid-request',
    'viewport-out-of-bounds',
    'missing-webview',
    'native-dispatch-failed',
    'cleanup-failed',
  ]);
});

test('parses an exact native pointer request without retaining untrusted input', () => {
  const parsed = parseNativePointerProgramRequest(request);

  assert.deepEqual(parsed, request);
  assert.notEqual(parsed, request);
  assert.notEqual(parsed.ticks, request.ticks);
  assert.notEqual(parsed.ticks[0]?.actions, request.ticks[0]?.actions);
  assert.equal('requiredCapabilities' in parsed, false);
});

test('rejects malformed native pointer requests at every nested boundary', () => {
  const inheritedRequest: unknown = Object.create(request);
  const invalid: readonly unknown[] = [
    null,
    [],
    {},
    inheritedRequest,
    { ...request, protocolVersion: 2 },
    { ...request, coordinateSpace: 'screen-pixels' },
    { ...request, programId: ' ' },
    { ...request, requiredCapabilities: ['pointer'] },
    { ...request, ticks: null },
    { ...request, ticks: [] },
    { ...request, ticks: [{ durationMs: 0, actions: [] }] },
    { ...request, ticks: [{ durationMs: -1, actions: [] }] },
    { ...request, ticks: [{ durationMs: 1.5, actions: [] }] },
    {
      ...request,
      ticks: [{ durationMs: Number.MAX_SAFE_INTEGER + 1, actions: [] }],
    },
    {
      ...request,
      ticks: [
        {
          durationMs: 0,
          actions: [{ type: 'pointerMove', x: -1, y: 0 }],
        },
      ],
    },
    {
      ...request,
      ticks: [
        {
          durationMs: 0,
          actions: [
            {
              type: 'pointerMove',
              x: Number.MAX_SAFE_INTEGER + 1,
              y: 0,
            },
          ],
        },
      ],
    },
    {
      ...request,
      ticks: [
        {
          durationMs: 0,
          actions: [{ type: 'pointerMove', x: 1.25, y: 0 }],
        },
      ],
    },
    {
      ...request,
      ticks: [
        {
          durationMs: 0,
          actions: [{ type: 'pointerDown', button: 'left' }],
        },
      ],
    },
    {
      ...request,
      ticks: [
        {
          durationMs: 0,
          actions: [{ type: 'scroll', deltaY: 20 }],
        },
      ],
    },
    {
      ...request,
      ticks: [
        {
          durationMs: 0,
          actions: [
            { type: 'pointerMove', x: 1, y: 1 },
            { type: 'pointerMove', x: 2, y: 2 },
          ],
        },
      ],
    },
  ];

  for (const candidate of invalid) {
    assert.throws(() => parseNativePointerProgramRequest(candidate));
  }
});

test('parses exact modifier-state transitions', () => {
  const modifierRequest = {
    protocolVersion: 5,
    coordinateSpace: 'screen-points',
    programId: 'shift-drag',
    ticks: [
      {
        durationMs: 0,
        actions: [{ type: 'modifierDown', modifier: 'shift' }],
      },
      ...request.ticks,
      {
        durationMs: 0,
        actions: [{ type: 'modifierUp', modifier: 'shift' }],
      },
    ],
  };

  assert.deepEqual(
    parseNativePointerProgramRequest(modifierRequest),
    modifierRequest,
  );
  for (const invalid of [
    {
      ...modifierRequest,
      ticks: [
        {
          durationMs: 0,
          actions: [{ type: 'modifierDown', modifier: 'space' }],
        },
        ...request.ticks,
      ],
    },
    {
      ...modifierRequest,
      ticks: [
        {
          durationMs: 0,
          actions: [{ type: 'modifierDown', modifier: 'shift' }],
        },
        ...request.ticks,
      ],
    },
  ]) {
    assert.throws(() => parseNativePointerProgramRequest(invalid));
  }
});

test('parses balanced Escape and clipboard transitions as native physical-key input', () => {
  const escapeRequest = {
    ...request,
    programId: 'drag-and-cancel',
    ticks: [
      ...request.ticks.slice(0, 2),
      { durationMs: 0, actions: [{ type: 'keyDown', key: 'escape' }] },
      { durationMs: 0, actions: [{ type: 'keyUp', key: 'escape' }] },
      ...request.ticks.slice(2),
    ],
  };

  assert.deepEqual(
    parseNativePointerProgramRequest(escapeRequest),
    escapeRequest,
  );
  for (const key of ['c', 'v', 'x']) {
    const clipboardRequest = {
      ...request,
      programId: `clipboard-${key}`,
      ticks: [
        {
          durationMs: 0,
          actions: [{ type: 'modifierDown', modifier: 'meta' }],
        },
        { durationMs: 0, actions: [{ type: 'keyDown', key }] },
        { durationMs: 0, actions: [{ type: 'keyUp', key }] },
        {
          durationMs: 0,
          actions: [{ type: 'modifierUp', modifier: 'meta' }],
        },
      ],
    };
    assert.deepEqual(
      parseNativePointerProgramRequest(clipboardRequest),
      clipboardRequest,
    );
  }
  for (const invalid of [
    {
      ...escapeRequest,
      ticks: escapeRequest.ticks.map((tick) => ({
        ...tick,
        actions: tick.actions.map((action) =>
          'key' in action ? { ...action, key: 'enter' } : action,
        ),
      })),
    },
    { ...escapeRequest, ticks: escapeRequest.ticks.slice(0, -3) },
  ]) {
    assert.throws(() => parseNativePointerProgramRequest(invalid));
  }
});

test('parses the exact native capability handshake', () => {
  assert.deepEqual(
    parseNativePointerCapabilities({
      protocolVersion: 5,
      platform: 'macos',
      supportedCoordinateSpaces: ['viewport-css-pixels', 'screen-points'],
      supportedDevices: [
        'pointer',
        'modifier-state',
        'physical-key',
        'scroll-wheel',
      ],
      scrollDeltaRange: [-2_147_483_647, 2_147_483_647],
    }),
    {
      protocolVersion: 5,
      platform: 'macos',
      supportedCoordinateSpaces: ['viewport-css-pixels', 'screen-points'],
      supportedDevices: [
        'pointer',
        'modifier-state',
        'physical-key',
        'scroll-wheel',
      ],
      scrollDeltaRange: [-2_147_483_647, 2_147_483_647],
    },
  );
});

test('rejects invalid capability handshake values and protocol versions', () => {
  const valid = {
    protocolVersion: 5,
    platform: 'macos',
    supportedCoordinateSpaces: ['viewport-css-pixels', 'screen-points'],
    supportedDevices: [
      'pointer',
      'modifier-state',
      'physical-key',
      'scroll-wheel',
    ],
    scrollDeltaRange: [-2_147_483_647, 2_147_483_647],
  };
  for (const candidate of [
    null,
    [],
    {},
    { ...valid, protocolVersion: 2 },
    { ...valid, protocolVersion: 4 },
    { ...valid, platform: 'windows' },
    { ...valid, supportedCoordinateSpaces: ['viewport-css-pixels'] },
    {
      ...valid,
      supportedCoordinateSpaces: ['screen-points', 'viewport-css-pixels'],
    },
    { ...valid, supportedDevices: [] },
    { ...valid, supportedDevices: ['pointer', 'keyboard'] },
    {
      ...valid,
      supportedDevices: ['pointer', 'modifier-state', 'physical-key'],
    },
    { ...valid, supportedDevices: ['modifier-state', 'pointer'] },
  ]) {
    assert.throws(() => parseNativePointerCapabilities(candidate));
  }
});

test('parses structured perform and release success responses', () => {
  const nativeDispatchLog = [
    'delivery=window-send-event phase=Down responder=WKWebView eventDispatched=true',
  ];
  assert.deepEqual(
    parseNativePerformSuccess({
      status: 'success',
      protocolVersion: 5,
      command: 'perform',
      programId: 'create-rectangle',
      executedEventCount: 4,
      elapsedDurationMs: 160,
      finalPointerState: pointerState,
      nativeDispatchLog,
    }),
    {
      status: 'success',
      protocolVersion: 5,
      command: 'perform',
      programId: 'create-rectangle',
      executedEventCount: 4,
      elapsedDurationMs: 160,
      finalPointerState: pointerState,
      nativeDispatchLog,
    },
  );
  const release = parseNativeReleaseSuccess({
    status: 'success',
    protocolVersion: 5,
    command: 'release_all',
    executedEventCount: 1,
    elapsedDurationMs: 0,
    finalPointerState: {
      position: null,
      pressedButtons: [],
      pressedModifiers: [],
      pressedKeys: [],
    },
  });
  const clearedPointerState: NativeClearedPointerState =
    release.finalPointerState;
  assert.deepEqual(release, {
    status: 'success',
    protocolVersion: 5,
    command: 'release_all',
    executedEventCount: 1,
    elapsedDurationMs: 0,
    finalPointerState: clearedPointerState,
  });
});

test('rejects release success responses that retain pointer state', () => {
  const release = {
    status: 'success',
    protocolVersion: 5,
    command: 'release_all',
    executedEventCount: 1,
    elapsedDurationMs: 0,
    finalPointerState: {
      position: null,
      pressedButtons: [],
      pressedModifiers: [],
    },
  };

  assert.throws(() =>
    parseNativeReleaseSuccess({
      ...release,
      finalPointerState: {
        position: { x: 20, y: 30 },
        pressedButtons: [],
        pressedModifiers: [],
        pressedKeys: [],
      },
    }),
  );
  assert.throws(() =>
    parseNativeReleaseSuccess({
      ...release,
      finalPointerState: {
        position: null,
        pressedButtons: ['primary'],
        pressedModifiers: [],
        pressedKeys: [],
      },
    }),
  );
  assert.throws(() =>
    parseNativeReleaseSuccess({
      ...release,
      finalPointerState: {
        position: null,
        pressedButtons: [],
        pressedModifiers: [],
        pressedKeys: ['escape'],
      },
    }),
  );
});

test('rejects unsafe success response counters and malformed pointer state', () => {
  const success = {
    status: 'success',
    protocolVersion: 5,
    command: 'perform',
    programId: 'program',
    executedEventCount: 2,
    elapsedDurationMs: 20,
    finalPointerState: pointerState,
    nativeDispatchLog: [],
  };
  for (const candidate of [
    null,
    [],
    {},
    { ...success, status: 'error' },
    { ...success, command: 'release_all' },
    { ...success, protocolVersion: 2 },
    { ...success, executedEventCount: -1 },
    { ...success, executedEventCount: 1.5 },
    { ...success, elapsedDurationMs: Number.MAX_SAFE_INTEGER + 1 },
    { ...success, finalPointerState: null },
    {
      ...success,
      finalPointerState: {
        position: { x: -1, y: 0 },
        pressedButtons: [],
        pressedModifiers: [],
        pressedKeys: [],
      },
    },
    {
      ...success,
      finalPointerState: {
        position: { x: 0, y: 0 },
        pressedButtons: ['primary', 'primary'],
        pressedModifiers: [],
        pressedKeys: [],
      },
    },
  ]) {
    assert.throws(() => parseNativePerformSuccess(candidate));
  }
});

test('parses structured errors with stable nullable diagnostics', () => {
  const error = {
    status: 'error',
    protocolVersion: 5,
    command: 'perform',
    code: 'native-dispatch-failed',
    message: 'AppKit rejected the event',
    programId: 'create-rectangle',
    tickIndex: 2,
    actionIndex: 0,
    platformReason: 'CGEvent post returned false',
    executedEventCount: 2,
    elapsedDurationMs: 40,
    finalPointerState: {
      position: { x: 120, y: 80 },
      pressedButtons: ['primary'],
      pressedModifiers: ['shift'],
      pressedKeys: ['escape'],
    },
  };

  assert.deepEqual(parseNativePointerError(error), error);
  assert.deepEqual(
    parseNativePointerError({
      ...error,
      command: 'capabilities',
      code: 'version-mismatch',
      programId: null,
      tickIndex: null,
      actionIndex: null,
      platformReason: null,
      executedEventCount: 0,
      elapsedDurationMs: 0,
      finalPointerState: {
        position: null,
        pressedButtons: [],
        pressedModifiers: [],
        pressedKeys: [],
      },
    }),
    {
      ...error,
      command: 'capabilities',
      code: 'version-mismatch',
      programId: null,
      tickIndex: null,
      actionIndex: null,
      platformReason: null,
      executedEventCount: 0,
      elapsedDurationMs: 0,
      finalPointerState: {
        position: null,
        pressedButtons: [],
        pressedModifiers: [],
        pressedKeys: [],
      },
    },
  );
});

test('rejects malformed error objects and extra enum values', () => {
  const error = {
    status: 'error',
    protocolVersion: 5,
    command: 'perform',
    code: 'invalid-request',
    message: 'invalid',
    programId: 'program',
    tickIndex: null,
    actionIndex: null,
    platformReason: null,
    executedEventCount: 0,
    elapsedDurationMs: 0,
    finalPointerState: {
      position: null,
      pressedButtons: [],
      pressedModifiers: [],
      pressedKeys: [],
    },
  };
  for (const candidate of [
    null,
    [],
    {},
    { ...error, status: 'success' },
    { ...error, protocolVersion: 2 },
    { ...error, command: 'reset' },
    { ...error, code: 'unknown' },
    { ...error, message: '' },
    { ...error, programId: 4 },
    { ...error, tickIndex: -1 },
    { ...error, actionIndex: 0.5 },
    { ...error, platformReason: false },
    { ...error, executedEventCount: -1 },
    { ...error, finalPointerState: [] },
  ]) {
    assert.throws(() => parseNativePointerError(candidate));
  }
});

test('validates exact native wheel payloads and advertised physical pixel limits', () => {
  const wheel = {
    ...request,
    ticks: [
      {
        durationMs: 100,
        actions: [{ type: 'scroll', x: 956, y: 343, deltaX: 60, deltaY: -80 }],
      },
    ],
  };
  assert.deepEqual(parseNativePointerProgramRequest(wheel), wheel);
  for (const action of [
    { type: 'scroll', x: 956, y: 343, deltaX: 0, deltaY: 0 },
    { type: 'scroll', x: -1, y: 343, deltaX: 60, deltaY: -80 },
    { type: 'scroll', x: 956, y: 343, deltaX: 2_147_483_648, deltaY: -80 },
    { type: 'scroll', x: 956, y: 343, deltaX: -2_147_483_648, deltaY: -80 },
    { type: 'scroll', x: 956, y: 343, deltaX: 0.5, deltaY: -80 },
    { type: 'scroll', x: 956, y: 343, deltaX: 60, deltaY: -80, ctrlKey: true },
  ]) {
    assert.throws(() =>
      parseNativePointerProgramRequest({
        ...wheel,
        ticks: [{ durationMs: 100, actions: [action] }],
      }),
    );
  }
});
