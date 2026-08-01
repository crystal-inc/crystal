import { describe, expect, it, vi } from 'vitest';

import * as Renderer from '../../src';
import {
  addAbortSignalListener,
  isAbortSignalAborted,
  isGenuineAbortSignal,
  removeAbortSignalListener,
} from '../../src/render-core/abortSignalBoundary';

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

  it('uses the Node proxy detector before brand checks so a rejected proxy triggers zero traps', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(process, 'getBuiltinModule');
    const originalGetBuiltinModule = process.getBuiltinModule;
    const util = originalGetBuiltinModule('node:util') as typeof import('node:util');
    let observedValue: unknown;
    const isProxy = vi.fn((value: unknown) => {
      observedValue = value;
      return util.types.isProxy(value);
    });
    const getBuiltinModule = vi.fn((specifier: string) => {
      if (specifier === 'node:util') {
        return { types: { isProxy } };
      }
      return originalGetBuiltinModule(specifier);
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
      Object.defineProperty(process, 'getBuiltinModule', {
        ...descriptor,
        value: getBuiltinModule,
      });
      vi.resetModules();
      const freshBoundary = await import('../../src/render-core/abortSignalBoundary');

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
      }
      vi.resetModules();
    }
  });

  it('falls back when getBuiltinModule is unavailable and swallows a throwing proxy trap', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(process, 'getBuiltinModule');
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
      Object.defineProperty(process, 'getBuiltinModule', {
        ...descriptor,
        value: undefined,
      });
      vi.resetModules();
      const freshBoundary = await import('../../src/render-core/abortSignalBoundary');

      expect(freshBoundary.isGenuineAbortSignal(proxy)).toBe(false);
    } finally {
      if (descriptor) {
        Object.defineProperty(process, 'getBuiltinModule', descriptor);
      }
      vi.resetModules();
    }
  });

  it('accepts a genuine iframe signal and preserves cross-realm state and listener behavior', () => {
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
    const dispatchEvent = EventTarget.prototype.dispatchEvent;

    addAbortSignalListener(signal, listener);
    dispatchEvent.call(signal, new Event('abort'));
    dispatchEvent.call(signal, new Event('abort'));

    expect(listener).toHaveBeenCalledTimes(1);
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
