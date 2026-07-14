const ABORTED_GETTER = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'aborted')?.get;
const ADD_EVENT_LISTENER = EventTarget.prototype.addEventListener;
const REMOVE_EVENT_LISTENER = EventTarget.prototype.removeEventListener;

type NodeProxyDetector = (value: unknown) => boolean;

function optionalNodeProxyDetector(): NodeProxyDetector | undefined {
  try {
    const process = (globalThis as {
      readonly process?: {
        readonly getBuiltinModule?: (id: string) => {
          readonly types?: { readonly isProxy?: NodeProxyDetector };
        };
      };
    }).process;
    return process?.getBuiltinModule?.('node:util').types?.isProxy;
  } catch {
    return undefined;
  }
}

const IS_PROXY = optionalNodeProxyDetector();

function readAborted(value: object): boolean {
  if (!ABORTED_GETTER) throw new TypeError('AbortSignal.aborted intrinsic is unavailable');
  return Reflect.apply(ABORTED_GETTER, value, []) as boolean;
}

export function isGenuineAbortSignal(value: unknown): value is AbortSignal {
  if (value === null || typeof value !== 'object') return false;
  const probe = (): void => {};
  try {
    if (IS_PROXY?.(value)) return false;
    readAborted(value);
    Reflect.apply(ADD_EVENT_LISTENER, value, ['abort', probe]);
    Reflect.apply(REMOVE_EVENT_LISTENER, value, ['abort', probe]);
    return true;
  } catch {
    return false;
  }
}

export function isAbortSignalAborted(signal: AbortSignal): boolean {
  return readAborted(signal);
}

export function addAbortSignalListener(signal: AbortSignal, listener: EventListener): void {
  Reflect.apply(ADD_EVENT_LISTENER, signal, ['abort', listener, { once: true }]);
}

export function removeAbortSignalListener(signal: AbortSignal, listener: EventListener): void {
  Reflect.apply(REMOVE_EVENT_LISTENER, signal, ['abort', listener]);
}
