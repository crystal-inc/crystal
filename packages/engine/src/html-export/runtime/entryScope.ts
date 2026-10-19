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
  /**
   * Clears tracked timers/frames and removes tracked listeners. A released
   * binding stays released: nothing registered under it afterwards is tracked
   * or run.
   */
  release(binding: EntryBinding): void;
  /** Restores the patched globals. */
  dispose(): void;
}

/**
 * Timer id namespaces. Timeout and interval ids share one (browsers make
 * `clearTimeout` and `clearInterval` interchangeable); animation-frame ids are
 * their own and may equal a timer id.
 */
type TimerSpace = 'timer' | 'frame';
type AnyFn = (...args: unknown[]) => unknown;

interface ListenerRecord {
  readonly binding: EntryBinding;
  readonly target: EventTarget;
  readonly type: string;
  readonly capture: boolean;
  readonly listener: EventListenerOrEventListenerObject;
  readonly wrapper: EventListener;
  /** The unpatched remover this listener was added past. */
  readonly remove: EventTarget['removeEventListener'];
  /** Drops the record when the listener's `signal` aborts. */
  readonly onAbort: { signal: AbortSignal; handler: () => void } | null;
}

interface BindingState {
  readonly timers: Record<TimerSpace, Set<unknown>>;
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
  // Released bindings never come back: a late callback or registration made
  // under one is dropped instead of recreating its state. Weak, so a released
  // binding is collected with its last reference.
  const released = new WeakSet<EntryBinding>();
  const timerOwner: Record<TimerSpace, Map<unknown, EntryBinding>> = {
    timer: new Map(),
    frame: new Map(),
  };
  const wrappers = new WeakMap<
    EventTarget,
    Map<string, Map<EventListenerOrEventListenerObject, ListenerRecord>>
  >();
  let current: EntryBinding | null = null;

  /** The live state of a binding; null once it has been released. */
  const stateOf = (binding: EntryBinding): BindingState | null => {
    if (released.has(binding)) return null;
    let state = states.get(binding);
    if (!state) {
      state = {
        timers: { timer: new Set(), frame: new Set() },
        listeners: new Set(),
      };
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

  /**
   * Runs a registered callback as its binding; a throw is reported, not
   * rethrown. A callback of a released binding does not run.
   */
  function guarded(binding: EntryBinding, fn: () => unknown): unknown {
    if (released.has(binding)) return undefined;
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
      const state = stateOf(binding);
      if (!state) return;
      const signal =
        typeof options === 'object' ? (options.signal ?? null) : null;
      // An aborted signal adds nothing natively; there is nothing to track.
      if (signal?.aborted) return;
      const once = typeof options === 'object' && Boolean(options.once);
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
        // The platform has already dropped a `once` listener; forget it first
        // so the entry can add the same listener again from inside it.
        if (once) forget(record);
        guarded(binding, () =>
          typeof listener === 'function'
            ? listener.call(this, event)
            : listener.handleEvent(event),
        );
      };
      let onAbort: ListenerRecord['onAbort'] = null;
      if (signal) {
        // Added past the patch: the scope's own bookkeeping is not the entry's.
        const handler = () => forget(record);
        original.addEventListener.call(signal, 'abort', handler);
        onAbort = { signal, handler };
      }
      const record: ListenerRecord = {
        binding,
        target: this,
        type,
        capture,
        listener,
        wrapper,
        remove,
        onAbort,
      };
      byListener.set(listener, record);
      state.listeners.add(record);
      add.call(this, type, wrapper, options);
    };

  /** Drops the bookkeeping of a listener the platform no longer holds. */
  function forget(record: ListenerRecord): void {
    const byListener = wrappers
      .get(record.target)
      ?.get(`${record.capture ? 1 : 0}:${record.type}`);
    if (byListener?.get(record.listener) === record)
      byListener.delete(record.listener);
    states.get(record.binding)?.listeners.delete(record);
    if (record.onAbort)
      original.removeEventListener.call(
        record.onAbort.signal,
        'abort',
        record.onAbort.handler,
      );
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

  function forgetTimer(space: TimerSpace, id: unknown): void {
    const binding = timerOwner[space].get(id);
    if (!binding) return;
    timerOwner[space].delete(id);
    states.get(binding)?.timers[space].delete(id);
  }

  function trackTimer(
    register: AnyFn,
    space: TimerSpace,
    once: boolean,
  ): AnyFn {
    const frame = space === 'frame';
    return function (this: unknown, callback: unknown, ...rest: unknown[]) {
      const binding = current;
      if (!binding || typeof callback !== 'function')
        return register.call(win, callback, ...rest);
      const state = stateOf(binding);
      // Registered under a released binding: never scheduled. 0 is an id no
      // timer or frame ever has, so cancelling it is a no-op.
      if (!state) return 0;
      const args = frame ? [] : rest.slice(1);
      const wrapped = (...callArgs: unknown[]) => {
        if (once && timerOwner[space].get(id) === binding)
          forgetTimer(space, id);
        guarded(binding, () =>
          (callback as AnyFn).apply(win, frame ? callArgs : args),
        );
      };
      // Read by `wrapped` only once the timer fires, after this assignment.
      const id: unknown = register.call(
        win,
        wrapped,
        ...(frame ? [] : rest.slice(0, 1)),
      );
      timerOwner[space].set(id, binding);
      state.timers[space].add(id);
      return id;
    };
  }

  function untrack(
    cancel: AnyFn | undefined,
    space: TimerSpace,
  ): AnyFn | undefined {
    if (!cancel) return undefined;
    return function (this: unknown, id: unknown) {
      forgetTimer(space, id);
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
  w.setTimeout = trackTimer(original.setTimeout, 'timer', true);
  w.setInterval = trackTimer(original.setInterval, 'timer', false);
  w.clearTimeout = untrack(original.clearTimeout, 'timer')!;
  w.clearInterval = untrack(original.clearInterval, 'timer')!;
  if (original.requestAnimationFrame)
    w.requestAnimationFrame = trackTimer(
      original.requestAnimationFrame,
      'frame',
      true,
    );
  if (original.cancelAnimationFrame)
    w.cancelAnimationFrame = untrack(original.cancelAnimationFrame, 'frame');
  if (original.queueMicrotask) {
    const queue = original.queueMicrotask;
    w.queueMicrotask = function (this: unknown, callback: unknown) {
      const binding = current;
      if (!binding || typeof callback !== 'function')
        return queue.call(win, callback);
      if (released.has(binding)) return undefined;
      // `guarded` skips the callback if the binding is released meanwhile.
      return queue.call(win, () => guarded(binding, callback as AnyFn));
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
    released.add(binding);
    const state = states.get(binding);
    if (!state) return;
    for (const id of state.timers.timer) {
      timerOwner.timer.delete(id);
      // Either clear function cancels either kind of timer id.
      original.clearTimeout.call(win, id);
    }
    for (const id of state.timers.frame) {
      timerOwner.frame.delete(id);
      original.cancelAnimationFrame?.call(win, id);
    }
    for (const record of [...state.listeners]) {
      forget(record);
      record.remove.call(
        record.target,
        record.type,
        record.wrapper,
        record.capture,
      );
    }
    states.delete(binding);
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
