/** One run of one entry on one occurrence body. Identity is the binding object. */
export interface EntryBinding {
  readonly entryId: string;
  readonly nodeId: string;
  readonly element: HTMLElement;
}

/**
 * Attribution and release of everything an entry registers asynchronously:
 * listeners, timers, animation frames and microtasks. Registrations made while
 * a binding is running — synchronously, or from a callback that binding
 * registered — are recorded on it, and their callbacks re-enter it and report
 * a throw on it instead of escaping to the page.
 */
export interface EntryScope {
  /** Runs `fn` as `binding`, tracking registrations made during it. */
  run<T>(binding: EntryBinding, fn: () => T): T;
  /** Clears tracked timers/frames and removes tracked listeners. */
  release(binding: EntryBinding): void;
  /** Restores the patched globals. */
  dispose(): void;
}

type TimerKind = 'timeout' | 'interval' | 'frame';
type AnyFn = (...args: unknown[]) => unknown;

interface ListenerRecord {
  readonly target: EventTarget;
  readonly type: string;
  readonly capture: boolean;
  readonly listener: EventListenerOrEventListenerObject;
  readonly wrapper: EventListener;
  /** The unpatched remover this listener was added past. */
  readonly remove: EventTarget['removeEventListener'];
}

interface BindingState {
  readonly timers: Map<unknown, TimerKind>;
  readonly listeners: Set<ListenerRecord>;
}

interface PatchableWindow {
  setTimeout: AnyFn;
  setInterval: AnyFn;
  clearTimeout: AnyFn;
  clearInterval: AnyFn;
  requestAnimationFrame?: AnyFn;
  cancelAnimationFrame?: AnyFn;
  queueMicrotask?: AnyFn;
  EventTarget: typeof EventTarget;
}

function captureOf(options: boolean | EventListenerOptions | undefined) {
  return typeof options === 'boolean' ? options : Boolean(options?.capture);
}

export function installEntryScope(
  win: Window,
  onError: (binding: EntryBinding | null, error: unknown) => void,
): EntryScope {
  const w = win as unknown as PatchableWindow;
  const proto = w.EventTarget.prototype;
  const original = {
    addEventListener: proto.addEventListener,
    removeEventListener: proto.removeEventListener,
    setTimeout: w.setTimeout,
    setInterval: w.setInterval,
    clearTimeout: w.clearTimeout,
    clearInterval: w.clearInterval,
    requestAnimationFrame: w.requestAnimationFrame,
    cancelAnimationFrame: w.cancelAnimationFrame,
    queueMicrotask: w.queueMicrotask,
  };
  // Lifetime state of this scope: bindings are released by the runtime that
  // owns them, and everything is dropped on dispose.
  const states = new Map<EntryBinding, BindingState>();
  const timerOwner = new Map<unknown, EntryBinding>();
  const wrappers = new WeakMap<
    EventTarget,
    Map<string, Map<EventListenerOrEventListenerObject, ListenerRecord>>
  >();
  let current: EntryBinding | null = null;

  const stateOf = (binding: EntryBinding): BindingState => {
    let state = states.get(binding);
    if (!state) {
      state = { timers: new Map(), listeners: new Set() };
      states.set(binding, state);
    }
    return state;
  };

  function enter<T>(binding: EntryBinding, fn: () => T): T {
    const previous = current;
    current = binding;
    try {
      return fn();
    } finally {
      current = previous;
    }
  }

  /** Runs a registered callback as its binding; a throw is reported, not rethrown. */
  function guarded(binding: EntryBinding, fn: () => unknown): unknown {
    try {
      return enter(binding, fn);
    } catch (error) {
      onError(binding, error);
      return undefined;
    }
  }

  const patchedAdd = (
    add: EventTarget['addEventListener'],
    remove: EventTarget['removeEventListener'],
  ) =>
    function addEventListener(
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ): void {
      const binding = current;
      if (!binding || listener === null)
        return add.call(this, type, listener, options);
      const capture = captureOf(options);
      const slot = `${capture ? 1 : 0}:${type}`;
      let byType = wrappers.get(this);
      if (!byType) {
        byType = new Map();
        wrappers.set(this, byType);
      }
      let byListener = byType.get(slot);
      if (!byListener) {
        byListener = new Map();
        byType.set(slot, byListener);
      }
      if (byListener.has(listener)) return;
      const wrapper: EventListener = function (this: unknown, event: Event) {
        guarded(binding, () =>
          typeof listener === 'function'
            ? listener.call(this, event)
            : listener.handleEvent(event),
        );
      };
      const record: ListenerRecord = {
        target: this,
        type,
        capture,
        listener,
        wrapper,
        remove,
      };
      byListener.set(listener, record);
      stateOf(binding).listeners.add(record);
      add.call(this, type, wrapper, options);
    };

  function forget(record: ListenerRecord): void {
    wrappers
      .get(record.target)
      ?.get(`${record.capture ? 1 : 0}:${record.type}`)
      ?.delete(record.listener);
    for (const state of states.values()) state.listeners.delete(record);
  }

  const patchedRemove = (remove: EventTarget['removeEventListener']) =>
    function removeEventListener(
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | EventListenerOptions,
    ): void {
      const record =
        listener === null
          ? undefined
          : wrappers
              .get(this)
              ?.get(`${captureOf(options) ? 1 : 0}:${type}`)
              ?.get(listener);
      if (!record) return remove.call(this, type, listener, options);
      forget(record);
      record.remove.call(this, type, record.wrapper, options);
    };

  function trackTimer(register: AnyFn, kind: TimerKind, once: boolean): AnyFn {
    return function (this: unknown, callback: unknown, ...rest: unknown[]) {
      const binding = current;
      if (!binding || typeof callback !== 'function')
        return register.call(win, callback, ...rest);
      const args = kind === 'frame' ? [] : rest.slice(1);
      const wrapped = (...callArgs: unknown[]) => {
        if (once) {
          timerOwner.delete(id);
          states.get(binding)?.timers.delete(id);
        }
        guarded(binding, () =>
          (callback as AnyFn).apply(win, kind === 'frame' ? callArgs : args),
        );
      };
      // Read by `wrapped` only once the timer fires, after this assignment.
      const id: unknown = register.call(
        win,
        wrapped,
        ...(kind === 'frame' ? [] : rest.slice(0, 1)),
      );
      timerOwner.set(id, binding);
      stateOf(binding).timers.set(id, kind);
      return id;
    };
  }

  function untrack(cancel: AnyFn | undefined): AnyFn | undefined {
    if (!cancel) return undefined;
    return function (this: unknown, id: unknown) {
      const binding = timerOwner.get(id);
      if (binding) {
        timerOwner.delete(id);
        states.get(binding)?.timers.delete(id);
      }
      return cancel.call(win, id);
    };
  }

  proto.addEventListener = patchedAdd(
    original.addEventListener,
    original.removeEventListener,
  );
  proto.removeEventListener = patchedRemove(original.removeEventListener);
  // Some environments (jsdom) give the window its own listener methods rather
  // than inheriting the prototype's; patch those too.
  const ownWindowMethods =
    Object.prototype.hasOwnProperty.call(win, 'addEventListener') &&
    win.addEventListener !== original.addEventListener;
  const windowAdd = win.addEventListener;
  const windowRemove = win.removeEventListener;
  if (ownWindowMethods) {
    win.addEventListener = patchedAdd(windowAdd, windowRemove);
    win.removeEventListener = patchedRemove(windowRemove);
  }
  w.setTimeout = trackTimer(original.setTimeout, 'timeout', true);
  w.setInterval = trackTimer(original.setInterval, 'interval', false);
  w.clearTimeout = untrack(original.clearTimeout)!;
  w.clearInterval = untrack(original.clearInterval)!;
  if (original.requestAnimationFrame)
    w.requestAnimationFrame = trackTimer(
      original.requestAnimationFrame,
      'frame',
      true,
    );
  if (original.cancelAnimationFrame)
    w.cancelAnimationFrame = untrack(original.cancelAnimationFrame);
  if (original.queueMicrotask) {
    const queue = original.queueMicrotask;
    w.queueMicrotask = function (this: unknown, callback: unknown) {
      const binding = current;
      if (!binding || typeof callback !== 'function')
        return queue.call(win, callback);
      return queue.call(win, () => {
        if (states.has(binding) || current === binding)
          guarded(binding, callback as AnyFn);
      });
    };
  }

  const onWindowError = (event: Event) => {
    const error = event as ErrorEvent;
    onError(null, error.error ?? error.message);
  };
  const onRejection = (event: Event) => {
    onError(null, (event as PromiseRejectionEvent).reason);
  };
  windowAdd.call(win, 'error', onWindowError);
  windowAdd.call(win, 'unhandledrejection', onRejection);

  function release(binding: EntryBinding): void {
    const state = states.get(binding);
    if (!state) return;
    states.delete(binding);
    for (const [id, kind] of state.timers) {
      timerOwner.delete(id);
      if (kind === 'timeout') original.clearTimeout.call(win, id);
      else if (kind === 'interval') original.clearInterval.call(win, id);
      else original.cancelAnimationFrame?.call(win, id);
    }
    for (const record of state.listeners) {
      wrappers
        .get(record.target)
        ?.get(`${record.capture ? 1 : 0}:${record.type}`)
        ?.delete(record.listener);
      record.remove.call(
        record.target,
        record.type,
        record.wrapper,
        record.capture,
      );
    }
  }

  return {
    run: (binding, fn) => {
      stateOf(binding);
      return enter(binding, fn);
    },
    release,
    dispose: () => {
      for (const binding of [...states.keys()]) release(binding);
      proto.addEventListener = original.addEventListener;
      proto.removeEventListener = original.removeEventListener;
      w.setTimeout = original.setTimeout;
      w.setInterval = original.setInterval;
      w.clearTimeout = original.clearTimeout;
      w.clearInterval = original.clearInterval;
      if (original.requestAnimationFrame)
        w.requestAnimationFrame = original.requestAnimationFrame;
      if (original.cancelAnimationFrame)
        w.cancelAnimationFrame = original.cancelAnimationFrame;
      if (original.queueMicrotask) w.queueMicrotask = original.queueMicrotask;
      if (ownWindowMethods) {
        win.addEventListener = windowAdd;
        win.removeEventListener = windowRemove;
      }
      windowRemove.call(win, 'error', onWindowError);
      windowRemove.call(win, 'unhandledrejection', onRejection);
    },
  };
}
