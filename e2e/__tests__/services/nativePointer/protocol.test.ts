import assert from "node:assert/strict";
import test from "node:test";

import {
  NATIVE_POINTER_ERROR_CODES,
  NATIVE_POINTER_PROTOCOL_VERSION,
  parseNativePointerCapabilities,
  parseNativePointerError,
  parseNativePerformSuccess,
  parseNativePointerProgramRequest,
  parseNativeReleaseSuccess,
  type NativeClearedPointerState,
} from "../../../services/nativePointer/protocol.ts";

const pointerState = {
  position: { x: 120, y: 80 },
  pressedButtons: [],
};

const request = {
  protocolVersion: 1,
  programId: "create-rectangle",
  ticks: [
    {
      durationMs: 120,
      actions: [{ type: "pointerMove", x: 120, y: 80 }],
    },
    {
      durationMs: 0,
      actions: [{ type: "pointerDown", button: "primary" }],
    },
    {
      durationMs: 40,
      actions: [],
    },
    {
      durationMs: 0,
      actions: [{ type: "pointerUp", button: "primary" }],
    },
  ],
};

test("locks protocol version and the stable native error vocabulary", () => {
  assert.equal(NATIVE_POINTER_PROTOCOL_VERSION, 1);
  assert.deepEqual(NATIVE_POINTER_ERROR_CODES, [
    "version-mismatch",
    "unsupported-capability",
    "invalid-request",
    "viewport-out-of-bounds",
    "missing-webview",
    "native-dispatch-failed",
    "cleanup-failed",
  ]);
});

test("parses an exact native pointer request without retaining untrusted input", () => {
  const parsed = parseNativePointerProgramRequest(request);

  assert.deepEqual(parsed, request);
  assert.notEqual(parsed, request);
  assert.notEqual(parsed.ticks, request.ticks);
  assert.notEqual(parsed.ticks[0]?.actions, request.ticks[0]?.actions);
  assert.equal("requiredCapabilities" in parsed, false);
});

test("rejects malformed native pointer requests at every nested boundary", () => {
  const inheritedRequest: unknown = Object.create(request);
  const invalid: readonly unknown[] = [
    null,
    [],
    {},
    inheritedRequest,
    { ...request, protocolVersion: 2 },
    { ...request, programId: " " },
    { ...request, requiredCapabilities: ["pointer"] },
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
          actions: [{ type: "pointerMove", x: -1, y: 0 }],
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
              type: "pointerMove",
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
          actions: [{ type: "pointerMove", x: 1.25, y: 0 }],
        },
      ],
    },
    {
      ...request,
      ticks: [
        {
          durationMs: 0,
          actions: [{ type: "pointerDown", button: "left" }],
        },
      ],
    },
    {
      ...request,
      ticks: [
        {
          durationMs: 0,
          actions: [{ type: "scroll", deltaY: 20 }],
        },
      ],
    },
    {
      ...request,
      ticks: [
        {
          durationMs: 0,
          actions: [
            { type: "pointerMove", x: 1, y: 1 },
            { type: "pointerMove", x: 2, y: 2 },
          ],
        },
      ],
    },
  ];

  for (const candidate of invalid) {
    assert.throws(() => parseNativePointerProgramRequest(candidate));
  }
});

test("parses the exact native capability handshake", () => {
  assert.deepEqual(
    parseNativePointerCapabilities({
      protocolVersion: 1,
      platform: "macos",
      coordinateSpace: "viewport-css-pixels",
      supportedDevices: ["pointer"],
    }),
    {
      protocolVersion: 1,
      platform: "macos",
      coordinateSpace: "viewport-css-pixels",
      supportedDevices: ["pointer"],
    },
  );
});

test("rejects invalid capability handshake values and protocol versions", () => {
  const valid = {
    protocolVersion: 1,
    platform: "macos",
    coordinateSpace: "viewport-css-pixels",
    supportedDevices: ["pointer"],
  };
  for (const candidate of [
    null,
    [],
    {},
    { ...valid, protocolVersion: 2 },
    { ...valid, platform: "windows" },
    { ...valid, coordinateSpace: "screen-pixels" },
    { ...valid, supportedDevices: [] },
    { ...valid, supportedDevices: ["pointer", "keyboard"] },
  ]) {
    assert.throws(() => parseNativePointerCapabilities(candidate));
  }
});

test("parses structured perform and release success responses", () => {
  const nativeDispatchLog = [
    "delivery=window-send-event phase=Down responder=WKWebView eventDispatched=true",
  ];
  assert.deepEqual(
    parseNativePerformSuccess({
      status: "success",
      protocolVersion: 1,
      command: "perform",
      programId: "create-rectangle",
      executedEventCount: 4,
      elapsedDurationMs: 160,
      finalPointerState: pointerState,
      nativeDispatchLog,
    }),
    {
      status: "success",
      protocolVersion: 1,
      command: "perform",
      programId: "create-rectangle",
      executedEventCount: 4,
      elapsedDurationMs: 160,
      finalPointerState: pointerState,
      nativeDispatchLog,
    },
  );
  const release = parseNativeReleaseSuccess({
    status: "success",
    protocolVersion: 1,
    command: "release_all",
    executedEventCount: 1,
    elapsedDurationMs: 0,
    finalPointerState: {
      position: null,
      pressedButtons: [],
    },
  });
  const clearedPointerState: NativeClearedPointerState =
    release.finalPointerState;
  assert.deepEqual(release, {
    status: "success",
    protocolVersion: 1,
    command: "release_all",
    executedEventCount: 1,
    elapsedDurationMs: 0,
    finalPointerState: clearedPointerState,
  });
});

test("rejects release success responses that retain pointer state", () => {
  const release = {
    status: "success",
    protocolVersion: 1,
    command: "release_all",
    executedEventCount: 1,
    elapsedDurationMs: 0,
    finalPointerState: {
      position: null,
      pressedButtons: [],
    },
  };

  assert.throws(() =>
    parseNativeReleaseSuccess({
      ...release,
      finalPointerState: {
        position: { x: 20, y: 30 },
        pressedButtons: [],
      },
    }),
  );
  assert.throws(() =>
    parseNativeReleaseSuccess({
      ...release,
      finalPointerState: {
        position: null,
        pressedButtons: ["primary"],
      },
    }),
  );
});

test("rejects unsafe success response counters and malformed pointer state", () => {
  const success = {
    status: "success",
    protocolVersion: 1,
    command: "perform",
    programId: "program",
    executedEventCount: 2,
    elapsedDurationMs: 20,
    finalPointerState: pointerState,
    nativeDispatchLog: [],
  };
  for (const candidate of [
    null,
    [],
    {},
    { ...success, status: "error" },
    { ...success, command: "release_all" },
    { ...success, protocolVersion: 2 },
    { ...success, executedEventCount: -1 },
    { ...success, executedEventCount: 1.5 },
    { ...success, elapsedDurationMs: Number.MAX_SAFE_INTEGER + 1 },
    { ...success, finalPointerState: null },
    {
      ...success,
      finalPointerState: { position: { x: -1, y: 0 }, pressedButtons: [] },
    },
    {
      ...success,
      finalPointerState: {
        position: { x: 0, y: 0 },
        pressedButtons: ["primary", "primary"],
      },
    },
  ]) {
    assert.throws(() => parseNativePerformSuccess(candidate));
  }
});

test("parses structured errors with stable nullable diagnostics", () => {
  const error = {
    status: "error",
    protocolVersion: 1,
    command: "perform",
    code: "native-dispatch-failed",
    message: "AppKit rejected the event",
    programId: "create-rectangle",
    tickIndex: 2,
    actionIndex: 0,
    platformReason: "CGEvent post returned false",
    executedEventCount: 2,
    elapsedDurationMs: 40,
    finalPointerState: {
      position: { x: 120, y: 80 },
      pressedButtons: ["primary"],
    },
  };

  assert.deepEqual(parseNativePointerError(error), error);
  assert.deepEqual(
    parseNativePointerError({
      ...error,
      command: "capabilities",
      code: "version-mismatch",
      programId: null,
      tickIndex: null,
      actionIndex: null,
      platformReason: null,
      executedEventCount: 0,
      elapsedDurationMs: 0,
      finalPointerState: {
        position: null,
        pressedButtons: [],
      },
    }),
    {
      ...error,
      command: "capabilities",
      code: "version-mismatch",
      programId: null,
      tickIndex: null,
      actionIndex: null,
      platformReason: null,
      executedEventCount: 0,
      elapsedDurationMs: 0,
      finalPointerState: {
        position: null,
        pressedButtons: [],
      },
    },
  );
});

test("rejects malformed error objects and extra enum values", () => {
  const error = {
    status: "error",
    protocolVersion: 1,
    command: "perform",
    code: "invalid-request",
    message: "invalid",
    programId: "program",
    tickIndex: null,
    actionIndex: null,
    platformReason: null,
    executedEventCount: 0,
    elapsedDurationMs: 0,
    finalPointerState: {
      position: null,
      pressedButtons: [],
    },
  };
  for (const candidate of [
    null,
    [],
    {},
    { ...error, status: "success" },
    { ...error, protocolVersion: 2 },
    { ...error, command: "reset" },
    { ...error, code: "unknown" },
    { ...error, message: "" },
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
