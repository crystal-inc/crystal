type AbortSignalAbortedGetter = (this: unknown) => boolean;

function captureAbortSignalAbortedGetter(): AbortSignalAbortedGetter {
  const getter = Object.getOwnPropertyDescriptor(
    AbortSignal.prototype,
    'aborted',
  )?.get;
  if (!getter) {
    throw new Error('AbortSignal.prototype.aborted getter is unavailable');
  }
  return getter as AbortSignalAbortedGetter;
}

const abortSignalAbortedGetter = captureAbortSignalAbortedGetter();
// The listener methods come from the same implementation as the `aborted`
// getter: `AbortSignal`'s own `EventTarget`. In a browser that is the global
// `EventTarget.prototype`. A host can supply `AbortSignal` separately from its
// DOM (Vitest's jsdom keeps Node's), and the global `EventTarget` then rejects
// the signal.
const signalEventTarget = Object.getPrototypeOf(
  AbortSignal.prototype,
) as EventTarget;
const eventTargetAddEventListener = signalEventTarget.addEventListener;
const eventTargetRemoveEventListener = signalEventTarget.removeEventListener;

type ProxyDetector = (value: unknown) => boolean;

const nodeProxyDetector: ProxyDetector | undefined = (() => {
  try {
    const runtimeProcess = (
      globalThis as typeof globalThis & {
        process?: {
          getBuiltinModule?: (specifier: string) => unknown;
        };
      }
    ).process;
    const builtinUtil = runtimeProcess?.getBuiltinModule?.('node:util') as
      | { types?: { isProxy?: ProxyDetector } }
      | undefined;
    return builtinUtil?.types?.isProxy;
  } catch {
    return undefined;
  }
})();

export function isGenuineAbortSignal(value: unknown): value is AbortSignal {
  try {
    if (nodeProxyDetector?.(value)) return false;
    abortSignalAbortedGetter.call(value);
    return true;
  } catch {
    return false;
  }
}

export function isAbortSignalAborted(signal: AbortSignal): boolean {
  return abortSignalAbortedGetter.call(signal);
}

export function addAbortSignalListener(
  signal: AbortSignal,
  listener: EventListener,
): void {
  eventTargetAddEventListener.call(signal, 'abort', listener, { once: true });
}

export function removeAbortSignalListener(
  signal: AbortSignal,
  listener: EventListener,
): void {
  eventTargetRemoveEventListener.call(signal, 'abort', listener);
}
