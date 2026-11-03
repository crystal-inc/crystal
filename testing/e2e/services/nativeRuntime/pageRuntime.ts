import {
  observeOnboardingState,
  parseOnboardingState,
  type OnboardingState,
} from './onboardingState.ts';
import {
  CANVAS_POINTER_RECEIPT_BODY,
  parseCanvasPointerReceiptResult,
  type CanvasPointerReceiptResult,
} from './canvasPointerReceipt.ts';
import {
  SCENE_NODE_SIZE_BODY,
  parseSceneNodeSizeResult,
  type SceneNodeSizeResult,
} from './sceneNodeSize.ts';
import {
  LAYER_WINDOW_BODY,
  parseLayerWindowResult,
  type LayerWindowResult,
} from './layerWindow.ts';

export type NativePageRuntimeOperation =
  | 'onboarding-state'
  | 'canvas-pointer-receipt'
  | 'scene-node-local-size'
  | 'layer-window'
  | 'document-identity'
  | 'reload-main-webview'
  | 'activate-accessible-control'
  | 'scroll-accessible-control-into-view'
  | 'read-accessible-control-value'
  | 'get-session-storage-item'
  | 'set-session-storage-item'
  | 'remove-session-storage-item'
  | 'enable-session-storage-faults'
  | 'restore-session-storage-faults';

export type NativePageRuntimeResult =
  | OnboardingState
  | CanvasPointerReceiptResult
  | SceneNodeSizeResult
  | LayerWindowResult
  | Readonly<{ kind: 'document-identity'; id: string }>
  | Readonly<{ kind: 'reload-scheduled' }>
  | Readonly<{
      kind: 'accessible-control-activated';
      controlName: string;
    }>
  | Readonly<{
      kind: 'accessible-control-scrolled';
      controlName: string;
    }>
  | Readonly<{
      kind: 'accessible-control-value';
      controlName: string;
      value: string;
    }>
  | Readonly<{
      kind: 'session-storage-value';
      key: string;
      value: string | null;
    }>
  | Readonly<{ kind: 'session-storage-mutated' }>
  | Readonly<{
      kind: 'session-storage-faults';
      read: boolean;
      write: boolean;
    }>;

const PAGE_RUNTIME_BODY = `
if (__operation === "onboarding-state") return (${observeOnboardingState.toString()})();
${CANVAS_POINTER_RECEIPT_BODY}
${SCENE_NODE_SIZE_BODY}
${LAYER_WINDOW_BODY}
const __storage = window.sessionStorage;
const __documentSymbol = Symbol.for("crystal.e2e.document-identity");
if (!window[__documentSymbol]) {
  const __random =
    window.crypto && typeof window.crypto.randomUUID === "function"
      ? window.crypto.randomUUID()
      : String(Math.random());
  Object.defineProperty(window, __documentSymbol, {
    configurable: false,
    value: String(window.performance.timeOrigin) + ":" + __random,
  });
}
if (__operation === "document-identity") {
  return { kind: "document-identity", id: window[__documentSymbol] };
}

const __requireKey = () => {
  if (
    !__payload ||
    typeof __payload.key !== "string" ||
    __payload.key.trim().length === 0
  ) {
    throw new Error("Native page runtime requires a non-empty storage key");
  }
  return __payload.key;
};

const __normalizeText = (__value) =>
  typeof __value === "string"
    ? __value.trim().replace(/\\s+/g, " ")
    : "";
const __accessibleName = (__element) => {
    const __ariaLabel = __element.getAttribute("aria-label");
    if (__ariaLabel !== null) return __normalizeText(__ariaLabel);

    const __labelledBy = __element.getAttribute("aria-labelledby");
    if (__labelledBy !== null) {
      return __normalizeText(
        __labelledBy
          .split(/\\s+/)
          .map((__id) => document.getElementById(__id)?.textContent ?? "")
          .join(" "),
      );
    }

    const __labels = __element.labels;
    if (__labels && __labels.length > 0) {
      return __normalizeText(
        Array.from(__labels)
          .map((__label) => __label.textContent ?? "")
          .join(" "),
      );
    }

    const __title = __element.getAttribute("title");
    if (__title !== null) return __normalizeText(__title);
    if (__element instanceof HTMLButtonElement) {
      return __normalizeText(__element.textContent);
    }
    return "";
};
const __findAllByAccessibleName = (__name) =>
  Array.from(
    document.querySelectorAll(
      "[aria-label],[aria-labelledby],[title],input,select,textarea,button",
    ),
  ).filter((__element) => __accessibleName(__element) === __name);
const __findUniqueByAccessibleName = (__name) => {
  const __matches = __findAllByAccessibleName(__name);
  if (__matches.length !== 1) {
    throw new Error(
      "Native page runtime expected one accessible name " +
        JSON.stringify(__name) +
        ", found " +
        String(__matches.length),
    );
  }
  return __matches[0];
};

if (__operation === "reload-main-webview") {
  window.setTimeout(() => window.location.reload(), 0);
  return { kind: "reload-scheduled" };
}

if (__operation === "activate-accessible-control") {
  if (
    !__payload ||
    typeof __payload.controlName !== "string" ||
    __payload.controlName.trim().length === 0 ||
    !Object.prototype.hasOwnProperty.call(__payload, "textInput")
  ) {
    throw new Error(
      "Native page runtime requires an accessible control activation request",
    );
  }
  if (__payload.textInput !== null) {
    const __inputRequest = __payload.textInput;
    if (
      !__inputRequest ||
      typeof __inputRequest.name !== "string" ||
      __inputRequest.name.trim().length === 0 ||
      typeof __inputRequest.value !== "string"
    ) {
      throw new Error(
        "Native page runtime requires an exact text input mutation",
      );
    }
    const __input = __findUniqueByAccessibleName(__inputRequest.name);
    if (!(__input instanceof HTMLInputElement)) {
      throw new Error(
        "Native page runtime accessible text input is not an input element",
      );
    }
    __input.value = __inputRequest.value;
  }
  const __control = __findUniqueByAccessibleName(__payload.controlName);
  if (!(__control instanceof HTMLElement)) {
    throw new Error(
      "Native page runtime accessible control is not an HTML element",
    );
  }
  __control.click();
  return {
    kind: "accessible-control-activated",
    controlName: __payload.controlName,
  };
}

if (__operation === "scroll-accessible-control-into-view") {
  if (
    !__payload ||
    typeof __payload.controlName !== "string" ||
    __payload.controlName.trim().length === 0 ||
    typeof __payload.x !== "number" ||
    !Number.isFinite(__payload.x) ||
    typeof __payload.y !== "number" ||
    !Number.isFinite(__payload.y)
  ) {
    throw new Error(
      "Native page runtime requires an accessible control name to scroll",
    );
  }
  const __matches = __findAllByAccessibleName(__payload.controlName).filter(
    (__candidate) => __candidate instanceof HTMLElement,
  );
  if (__matches.length === 0) {
    throw new Error(
      "Native page runtime found no HTML scroll target for accessible name " +
        JSON.stringify(__payload.controlName),
    );
  }
  const __distance = (__candidate) => {
    const __rect = __candidate.getBoundingClientRect();
    const __dx = __rect.x + __rect.width / 2 - __payload.x;
    const __dy = __rect.y + __rect.height / 2 - __payload.y;
    return __dx * __dx + __dy * __dy;
  };
  const __ranked = __matches
    .map((__candidate) => ({ candidate: __candidate, distance: __distance(__candidate) }))
    .sort((__left, __right) => __left.distance - __right.distance);
  if (
    __ranked.length > 1 &&
    __ranked[0].distance === __ranked[1].distance
  ) {
    throw new Error(
      "Native page runtime found equally near scroll targets for accessible name " +
        JSON.stringify(__payload.controlName),
    );
  }
  const __control = __ranked[0].candidate;
  __control.scrollIntoView({
    block: "center",
    inline: "nearest",
    behavior: "instant",
  });
  return {
    kind: "accessible-control-scrolled",
    controlName: __payload.controlName,
  };
}

if (__operation === "read-accessible-control-value") {
  if (
    !__payload ||
    typeof __payload.controlName !== "string" ||
    __payload.controlName.trim().length === 0
  ) {
    throw new Error(
      "Native page runtime requires an accessible control name",
    );
  }
  const __control = __findUniqueByAccessibleName(__payload.controlName);
  let __value = __control.value;
  if (__control instanceof HTMLInputElement && __control.type === "checkbox") {
    __value = String(__control.checked);
  } else if (typeof __value !== "string" || __value === "") {
    const __pressed = __control.getAttribute("aria-pressed");
    if (__pressed === "true" || __pressed === "false") __value = __pressed;
  }
  if (typeof __value !== "string") {
    throw new Error(
      "Native page runtime accessible control has no string value",
    );
  }
  return {
    kind: "accessible-control-value",
    controlName: __payload.controlName,
    value: __value,
  };
}

if (__operation === "get-session-storage-item") {
  const key = __requireKey();
  return {
    kind: "session-storage-value",
    key,
    value: __storage.getItem(key),
  };
}

if (__operation === "set-session-storage-item") {
  const key = __requireKey();
  if (typeof __payload.value !== "string") {
    throw new Error("Native page runtime requires a raw string storage value");
  }
  __storage.setItem(key, __payload.value);
  return { kind: "session-storage-mutated" };
}

if (__operation === "remove-session-storage-item") {
  __storage.removeItem(__requireKey());
  return { kind: "session-storage-mutated" };
}

const __faultSymbol = Symbol.for("crystal.e2e.session-storage-faults");
if (__operation === "enable-session-storage-faults") {
  if (
    !__payload ||
    typeof __payload.read !== "boolean" ||
    typeof __payload.write !== "boolean"
  ) {
    throw new Error("Native page runtime requires explicit read/write faults");
  }
  let __faultState = window[__faultSymbol];
  if (!__faultState) {
    const __prototype = Object.getPrototypeOf(__storage);
    const __original = {
      getItem: __prototype.getItem,
      setItem: __prototype.setItem,
      removeItem: __prototype.removeItem,
      clear: __prototype.clear,
    };
    __faultState = {
      read: false,
      write: false,
      prototype: __prototype,
      original: __original,
    };
    Object.defineProperty(window, __faultSymbol, {
      configurable: true,
      value: __faultState,
    });
    __prototype.getItem = function (...args) {
      if (this === __storage && __faultState.read) {
        throw new Error("E2E sessionStorage read fault");
      }
      return Reflect.apply(__original.getItem, this, args);
    };
    __prototype.setItem = function (...args) {
      if (this === __storage && __faultState.write) {
        throw new Error("E2E sessionStorage write fault");
      }
      return Reflect.apply(__original.setItem, this, args);
    };
    __prototype.removeItem = function (...args) {
      if (this === __storage && __faultState.write) {
        throw new Error("E2E sessionStorage write fault");
      }
      return Reflect.apply(__original.removeItem, this, args);
    };
    __prototype.clear = function (...args) {
      if (this === __storage && __faultState.write) {
        throw new Error("E2E sessionStorage write fault");
      }
      return Reflect.apply(__original.clear, this, args);
    };
  }
  __faultState.read = __payload.read;
  __faultState.write = __payload.write;
  return {
    kind: "session-storage-faults",
    read: __faultState.read,
    write: __faultState.write,
  };
}

if (__operation === "restore-session-storage-faults") {
  const __faultState = window[__faultSymbol];
  if (__faultState) {
    __faultState.prototype.getItem = __faultState.original.getItem;
    __faultState.prototype.setItem = __faultState.original.setItem;
    __faultState.prototype.removeItem = __faultState.original.removeItem;
    __faultState.prototype.clear = __faultState.original.clear;
    delete window[__faultSymbol];
  }
  return { kind: "session-storage-faults", read: false, write: false };
}

throw new Error("Unknown native page runtime operation: " + __operation);
`;

export const NATIVE_PAGE_RUNTIME_SCRIPT = `
const __operation = arguments[0];
const __payload = arguments[1];
${PAGE_RUNTIME_BODY}
`;

export function directEvalPageRuntimeScript(
  operation: NativePageRuntimeOperation,
  payload: unknown,
): string {
  const encodedPayload = Buffer.from(
    JSON.stringify(payload ?? {}),
    'utf8',
  ).toString('base64');
  return `
var __cb = arguments[arguments.length - 1];
(async () => {
  try {
    const __operation = ${JSON.stringify(operation)};
    const __payload = JSON.parse(atob(${JSON.stringify(encodedPayload)}));
    const __value = await (async () => {
      ${PAGE_RUNTIME_BODY}
    })();
    __cb({ ok: true, value: __value, undef: false });
  } catch (__error) {
    __cb({
      ok: false,
      error: (__error && __error.message) || String(__error),
    });
  }
})();
`;
}

type UnknownRecord = Readonly<Record<string, unknown>>;

function fail(path: string, message: string): never {
  throw new Error(`Invalid native page runtime result at ${path}: ${message}`);
}

function record(value: unknown): UnknownRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail('result', 'expected an object');
  }
  return value as UnknownRecord;
}

function exactKeys(
  candidate: UnknownRecord,
  expected: readonly string[],
): void {
  const keys = new Set(expected);
  for (const key of Object.keys(candidate)) {
    if (!keys.has(key)) fail(`result.${key}`, 'unexpected field');
  }
  for (const key of expected) {
    if (!Object.hasOwn(candidate, key)) fail(`result.${key}`, 'missing field');
  }
}

export function parseNativePageRuntimeResult(
  operation: NativePageRuntimeOperation,
  value: unknown,
): NativePageRuntimeResult {
  if (operation === 'onboarding-state') return parseOnboardingState(value);
  if (operation === 'canvas-pointer-receipt')
    return parseCanvasPointerReceiptResult(value);
  if (operation === 'scene-node-local-size')
    return parseSceneNodeSizeResult(value);
  if (operation === 'layer-window') return parseLayerWindowResult(value);
  const candidate = record(value);
  if (operation === 'document-identity') {
    exactKeys(candidate, ['kind', 'id']);
    if (candidate.kind !== 'document-identity') {
      fail('result.kind', 'expected document-identity');
    }
    if (typeof candidate.id !== 'string' || candidate.id.trim().length === 0) {
      fail('result.id', 'expected a non-empty string');
    }
    return { kind: 'document-identity', id: candidate.id };
  }
  if (operation === 'reload-main-webview') {
    exactKeys(candidate, ['kind']);
    if (candidate.kind !== 'reload-scheduled') {
      fail('result.kind', 'expected reload-scheduled');
    }
    return { kind: 'reload-scheduled' };
  }
  if (operation === 'activate-accessible-control') {
    exactKeys(candidate, ['kind', 'controlName']);
    if (candidate.kind !== 'accessible-control-activated') {
      fail('result.kind', 'expected accessible-control-activated');
    }
    if (
      typeof candidate.controlName !== 'string' ||
      candidate.controlName.trim().length === 0
    ) {
      fail('result.controlName', 'expected a non-empty string');
    }
    return {
      kind: 'accessible-control-activated',
      controlName: candidate.controlName,
    };
  }
  if (operation === 'scroll-accessible-control-into-view') {
    exactKeys(candidate, ['kind', 'controlName']);
    if (candidate.kind !== 'accessible-control-scrolled') {
      fail('result.kind', 'expected accessible-control-scrolled');
    }
    if (
      typeof candidate.controlName !== 'string' ||
      candidate.controlName.trim().length === 0
    ) {
      fail('result.controlName', 'expected a non-empty string');
    }
    return {
      kind: 'accessible-control-scrolled',
      controlName: candidate.controlName,
    };
  }
  if (operation === 'read-accessible-control-value') {
    exactKeys(candidate, ['kind', 'controlName', 'value']);
    if (candidate.kind !== 'accessible-control-value') {
      fail('result.kind', 'expected accessible-control-value');
    }
    if (
      typeof candidate.controlName !== 'string' ||
      candidate.controlName.trim().length === 0
    ) {
      fail('result.controlName', 'expected a non-empty string');
    }
    if (typeof candidate.value !== 'string') {
      fail('result.value', 'expected a string');
    }
    return {
      kind: 'accessible-control-value',
      controlName: candidate.controlName,
      value: candidate.value,
    };
  }
  if (operation === 'get-session-storage-item') {
    exactKeys(candidate, ['kind', 'key', 'value']);
    if (candidate.kind !== 'session-storage-value') {
      fail('result.kind', 'expected session-storage-value');
    }
    if (
      typeof candidate.key !== 'string' ||
      candidate.key.trim().length === 0
    ) {
      fail('result.key', 'expected a non-empty string');
    }
    if (candidate.value !== null && typeof candidate.value !== 'string') {
      fail('result.value', 'expected a string or null');
    }
    return {
      kind: 'session-storage-value',
      key: candidate.key,
      value: candidate.value,
    };
  }
  if (
    operation === 'set-session-storage-item' ||
    operation === 'remove-session-storage-item'
  ) {
    exactKeys(candidate, ['kind']);
    if (candidate.kind !== 'session-storage-mutated') {
      fail('result.kind', 'expected session-storage-mutated');
    }
    return { kind: 'session-storage-mutated' };
  }

  exactKeys(candidate, ['kind', 'read', 'write']);
  if (candidate.kind !== 'session-storage-faults') {
    fail('result.kind', 'expected session-storage-faults');
  }
  if (typeof candidate.read !== 'boolean') {
    fail('result.read', 'expected a boolean');
  }
  if (typeof candidate.write !== 'boolean') {
    fail('result.write', 'expected a boolean');
  }
  return {
    kind: 'session-storage-faults',
    read: candidate.read,
    write: candidate.write,
  };
}
