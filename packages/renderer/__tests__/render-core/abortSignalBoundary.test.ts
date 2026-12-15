import { afterEach, describe, expect, it, vi } from 'vitest';

import * as Renderer from '../../src';
import {
  addAbortSignalListener,
  isAbortSignalAborted,
  isGenuineAbortSignal,
  removeAbortSignalListener,
} from '../../src/render-core/abortSignalBoundary';

/**
 * Vitest's jsdom environment keeps Node's `AbortController` and `AbortSignal`
 * beside jsdom's DOM. A page and its iframes share one DOM implementation, so a
 * cross-realm case swaps in jsdom's pair, as a browser page has it, before it
 * imports a fresh boundary.
 */
function useDomRealm(): void {
  const dom = (
    globalThis as unknown as {
      jsdom: {
        window: {
          AbortController: typeof AbortController;
          AbortSignal: typeof AbortSignal;
        };
      };
    }
  ).jsdom.window;
  vi.stubGlobal('AbortController', dom.AbortController);
  vi.stubGlobal('AbortSignal', dom.AbortSignal);
}

/**
 * Dispatches a synthetic abort through the signal implementation's own
 * `EventTarget`, with that implementation's `Event` (a real abort reveals it).
 */
function dispatchSyntheticAbort(signal: AbortSignal): void {
  const signalEventTarget = Object.getPrototypeOf(
    AbortSignal.prototype,
  ) as EventTarget;
  const probe = new AbortController();
  let SignalEvent: typeof Event = Event;
  probe.signal.onabort = (event) => {
    SignalEvent = event.constructor as typeof Event;
  };
  probe.abort();
  signalEventTarget.dispatchEvent.call(signal, new SignalEvent('abort'));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isGenuineAbortSignal', () => {
  it('accepts a local signal but rejects a structural lookalike and prototype forgery', () => {
    const controller = new AbortController();
    const lookalike = {
      aborted: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    const forgery = Object.create(AbortSignal.prototype) as AbortSignal;

    expect(isGenuineAbortSignal(controller.signal)).toBe(true);
    expect(isGenuineAbortSignal(lookalike)).toBe(false);
    expect(isGenuineAbortSignal(forgery)).toBe(false);
  });

  it('rejects every primitive runtime value before any AbortSignal capability is granted', () => {
    const primitives: ReadonlyArray<readonly [string, unknown]> = [
      ['undefined', undefined],
      ['null', null],
      ['false', false],
      ['true', true],
      ['number', 1],
      ['string', 'signal'],
      ['symbol', Symbol('signal')],
      ['bigint', 1n],
      ['function', () => undefined],
    ];

    for (const [name, value] of primitives) {
      expect(isGenuineAbortSignal(value), name).toBe(false);
    }
  });

  it('uses the Node proxy detector before brand checks so a rejected proxy triggers zero traps', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(
      process,
      'getBuiltinModule',
    );
    const util = await import('node:util');
    let observedValue: unknown;
    const isProxy = vi.fn((value: unknown) => {
      observedValue = value;
      return util.types.isProxy(value);
    });
    const getBuiltinModule = vi.fn((specifier: string) => {
      if (specifier !== 'node:util') {
        throw new Error(`unexpected builtin request: ${specifier}`);
      }
      return { types: { isProxy } };
    });
    const traps = {
      get: vi.fn(() => {
        throw new Error('get trap must not run');
      }),
      getPrototypeOf: vi.fn(() => {
        throw new Error('getPrototypeOf trap must not run');
      }),
      has: vi.fn(() => {
        throw new Error('has trap must not run');
      }),
      ownKeys: vi.fn(() => {
        throw new Error('ownKeys trap must not run');
      }),
      getOwnPropertyDescriptor: vi.fn(() => {
        throw new Error('getOwnPropertyDescriptor trap must not run');
      }),
    } satisfies ProxyHandler<AbortSignal>;
    const proxy = new Proxy(new AbortController().signal, traps);

    try {
      Object.defineProperty(
        process,
        'getBuiltinModule',
        descriptor
          ? { ...descriptor, value: getBuiltinModule }
          : {
              configurable: true,
              enumerable: false,
              value: getBuiltinModule,
              writable: true,
            },
      );
      vi.resetModules();
      const freshBoundary =
        await import('../../src/render-core/abortSignalBoundary');

      expect(freshBoundary.isGenuineAbortSignal(proxy)).toBe(false);
      expect(getBuiltinModule).toHaveBeenCalledWith('node:util');
      expect(isProxy).toHaveBeenCalledTimes(1);
      expect(observedValue).toBe(proxy);
      for (const trap of Object.values(traps)) {
        expect(trap).not.toHaveBeenCalled();
      }
    } finally {
      if (descriptor) {
        Object.defineProperty(process, 'getBuiltinModule', descriptor);
      } else {
        delete (process as unknown as { getBuiltinModule?: unknown })
          .getBuiltinModule;
      }
      vi.resetModules();
    }
  });

  it('preserves genuine signal behavior without a detector and exercises the swallowed proxy trap path', async () => {
    useDomRealm();
    const descriptor = Object.getOwnPropertyDescriptor(
      process,
      'getBuiltinModule',
    );
    let iframe: HTMLIFrameElement | undefined;
    let contentWindow: typeof window | undefined;
    const traps = {
      get: vi.fn(() => {
        throw new Error('browser fallback get trap');
      }),
      getPrototypeOf: vi.fn(() => {
        throw new Error('browser fallback getPrototypeOf trap');
      }),
      has: vi.fn(() => {
        throw new Error('browser fallback has trap');
      }),
      ownKeys: vi.fn(() => {
        throw new Error('browser fallback ownKeys trap');
      }),
      getOwnPropertyDescriptor: vi.fn(() => {
        throw new Error('browser fallback getOwnPropertyDescriptor trap');
      }),
    } satisfies ProxyHandler<AbortSignal>;
    const proxy = new Proxy(new AbortController().signal, traps);

    try {
      Object.defineProperty(
        process,
        'getBuiltinModule',
        descriptor
          ? { ...descriptor, value: undefined }
          : {
              configurable: true,
              enumerable: false,
              value: undefined,
              writable: true,
            },
      );
      vi.resetModules();
      const freshBoundary =
        await import('../../src/render-core/abortSignalBoundary');

      const controller = new AbortController();
      const retainedListener = vi.fn();
      const removedListener = vi.fn();
      expect(freshBoundary.isGenuineAbortSignal(controller.signal)).toBe(true);
      expect(freshBoundary.isAbortSignalAborted(controller.signal)).toBe(false);
      freshBoundary.addAbortSignalListener(controller.signal, retainedListener);
      freshBoundary.addAbortSignalListener(controller.signal, removedListener);
      freshBoundary.removeAbortSignalListener(
        controller.signal,
        removedListener,
      );
      dispatchSyntheticAbort(controller.signal);
      dispatchSyntheticAbort(controller.signal);
      expect(retainedListener).toHaveBeenCalledTimes(1);
      expect(removedListener).not.toHaveBeenCalled();
      controller.abort();
      expect(freshBoundary.isAbortSignalAborted(controller.signal)).toBe(true);
      expect(retainedListener).toHaveBeenCalledTimes(1);

      iframe = document.createElement('iframe');
      document.body.append(iframe);
      contentWindow = iframe.contentWindow as typeof window;
      expect(contentWindow.AbortSignal).not.toBe(AbortSignal);
      expect(contentWindow.EventTarget).not.toBe(EventTarget);
      const iframeController = new contentWindow.AbortController();
      const iframeListener = vi.fn();
      expect(freshBoundary.isGenuineAbortSignal(iframeController.signal)).toBe(
        true,
      );
      expect(freshBoundary.isAbortSignalAborted(iframeController.signal)).toBe(
        false,
      );
      freshBoundary.addAbortSignalListener(
        iframeController.signal,
        iframeListener,
      );
      iframeController.abort();
      expect(freshBoundary.isAbortSignalAborted(iframeController.signal)).toBe(
        true,
      );
      expect(iframeListener).toHaveBeenCalledTimes(1);

      let proxyResult: boolean | undefined;
      expect(() => {
        proxyResult = freshBoundary.isGenuineAbortSignal(proxy);
      }).not.toThrow();
      expect(proxyResult).toBe(false);
      // A private-field brand check rejects the proxy without a trap; an
      // older DOM reached one throwing trap. Either way the error is swallowed.
      expect(
        Object.values(traps).reduce(
          (calls, trap) => calls + trap.mock.calls.length,
          0,
        ),
      ).toBeLessThanOrEqual(1);
    } finally {
      contentWindow?.close();
      iframe?.remove();
      if (descriptor) {
        Object.defineProperty(process, 'getBuiltinModule', descriptor);
      } else {
        delete (process as unknown as { getBuiltinModule?: unknown })
          .getBuiltinModule;
      }
      vi.resetModules();
    }
  });

  it('accepts a genuine iframe signal and preserves cross-realm state and listener behavior', async () => {
    useDomRealm();
    vi.resetModules();
    const {
      addAbortSignalListener,
      isAbortSignalAborted,
      isGenuineAbortSignal,
    } = await import('../../src/render-core/abortSignalBoundary');
    const iframe = document.createElement('iframe');
    document.body.append(iframe);
    const contentWindow = iframe.contentWindow as typeof window;

    try {
      expect(contentWindow.AbortSignal).not.toBe(AbortSignal);
      expect(contentWindow.EventTarget).not.toBe(EventTarget);

      const controller = new contentWindow.AbortController();
      const listener = vi.fn();

      expect(isGenuineAbortSignal(controller.signal)).toBe(true);
      expect(isAbortSignalAborted(controller.signal)).toBe(false);
      addAbortSignalListener(controller.signal, listener);
      controller.abort();
      expect(isAbortSignalAborted(controller.signal)).toBe(true);
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      contentWindow.close();
      iframe.remove();
      vi.resetModules();
    }
  });

  it('brands a genuine signal without reading poisoned own state or listener properties', () => {
    const signal = new AbortController().signal;
    const aborted = vi.fn(() => {
      throw new Error('own aborted getter must not run');
    });
    const addEventListener = vi.fn(() => {
      throw new Error('own addEventListener getter must not run');
    });
    const removeEventListener = vi.fn(() => {
      throw new Error('own removeEventListener getter must not run');
    });
    Object.defineProperties(signal, {
      aborted: { configurable: true, get: aborted },
      addEventListener: { configurable: true, get: addEventListener },
      removeEventListener: { configurable: true, get: removeEventListener },
    });

    expect(isGenuineAbortSignal(signal)).toBe(true);
    expect(aborted).not.toHaveBeenCalled();
    expect(addEventListener).not.toHaveBeenCalled();
    expect(removeEventListener).not.toHaveBeenCalled();
  });
});

describe('AbortSignal state and listeners', () => {
  it('reads already-aborted intrinsic state without invoking a poisoned own aborted getter', () => {
    const controller = new AbortController();
    controller.abort();
    const aborted = vi.fn(() => {
      throw new Error('own aborted getter must not run');
    });
    Object.defineProperty(controller.signal, 'aborted', {
      configurable: true,
      get: aborted,
    });

    expect(isAbortSignalAborted(controller.signal)).toBe(true);
    expect(aborted).not.toHaveBeenCalled();
  });

  it('adds through the intrinsic EventTarget method without invoking a poisoned own add property', () => {
    const controller = new AbortController();
    const listener = vi.fn();
    const addEventListener = vi.fn(() => {
      throw new Error('own addEventListener getter must not run');
    });
    Object.defineProperty(controller.signal, 'addEventListener', {
      configurable: true,
      get: addEventListener,
    });

    addAbortSignalListener(controller.signal, listener);
    controller.abort();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(addEventListener).not.toHaveBeenCalled();
  });

  it('removes through the intrinsic method and prevents a later callback without reading a poisoned own remove property', () => {
    const controller = new AbortController();
    const listener = vi.fn();
    const removeEventListener = vi.fn(() => {
      throw new Error('own removeEventListener getter must not run');
    });
    Object.defineProperty(controller.signal, 'removeEventListener', {
      configurable: true,
      get: removeEventListener,
    });

    addAbortSignalListener(controller.signal, listener);
    removeAbortSignalListener(controller.signal, listener);
    controller.abort();

    expect(listener).not.toHaveBeenCalled();
    expect(removeEventListener).not.toHaveBeenCalled();
  });

  it('registers once so two synthetic abort events cannot deliver a duplicate callback', () => {
    const signal = new AbortController().signal;
    const listener = vi.fn();

    addAbortSignalListener(signal, listener);
    dispatchSyntheticAbort(signal);
    dispatchSyntheticAbort(signal);

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('listens through the signal implementation, not a global EventTarget from another one', async () => {
    // A host can supply AbortSignal apart from its DOM (Vitest's jsdom keeps
    // Node's). Give the boundary a global EventTarget that is not the signal's
    // and rejects every call, whatever the test environment provides.
    const foreignAdd = vi.fn(() => {
      throw new TypeError('not this implementation');
    });
    const foreignRemove = vi.fn(() => {
      throw new TypeError('not this implementation');
    });
    function ForeignEventTarget() {}
    ForeignEventTarget.prototype.addEventListener = foreignAdd;
    ForeignEventTarget.prototype.removeEventListener = foreignRemove;
    vi.stubGlobal('EventTarget', ForeignEventTarget);
    vi.resetModules();
    try {
      const boundary =
        await import('../../src/render-core/abortSignalBoundary');
      const controller = new AbortController();
      const kept = vi.fn();
      const removed = vi.fn();

      boundary.addAbortSignalListener(controller.signal, kept);
      boundary.addAbortSignalListener(controller.signal, removed);
      boundary.removeAbortSignalListener(controller.signal, removed);
      controller.abort();

      expect(kept).toHaveBeenCalledTimes(1);
      expect(removed).not.toHaveBeenCalled();
      expect(foreignAdd).not.toHaveBeenCalled();
      expect(foreignRemove).not.toHaveBeenCalled();
    } finally {
      vi.resetModules();
    }
  });

  it('throws native TypeError for invalid runtime misuse instead of silently accepting it', () => {
    const invalid = {} as AbortSignal;
    const listener = () => undefined;
    const invocations = [
      () => isAbortSignalAborted(invalid),
      () => addAbortSignalListener(invalid, listener),
      () => removeAbortSignalListener(invalid, listener),
    ];

    for (const invoke of invocations) {
      let thrown: unknown;
      try {
        invoke();
      } catch (error) {
        thrown = error;
      }
      // JSDOM's WebIDL layer creates this native TypeError in its VM realm, so
      // cross-realm `instanceof TypeError` is false even though the intrinsic throws it.
      expect(thrown).toMatchObject({ name: 'TypeError' });
    }
  });
});

describe('renderer root API boundary', () => {
  it('keeps all four abort helpers internal so the root barrel cannot become a public capability', () => {
    expect('isGenuineAbortSignal' in Renderer).toBe(false);
    expect('isAbortSignalAborted' in Renderer).toBe(false);
    expect('addAbortSignalListener' in Renderer).toBe(false);
    expect('removeAbortSignalListener' in Renderer).toBe(false);
  });
});
