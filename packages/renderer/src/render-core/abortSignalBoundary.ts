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
const eventTargetAddEventListener = EventTarget.prototype.addEventListener;
const eventTargetRemoveEventListener =
  EventTarget.prototype.removeEventListener;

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
