import { type TeamsBrowser } from './catalog.ts';

interface WireJournal {
  snapshot(): unknown;
  stop(): unknown;
}

/** Serialized into the page; keep every runtime dependency inside this function. */
function installWireJournal(): void {
  const key = '__crystalE2ECollaborationWireEvidence';
  if (Reflect.get(window, key)) return;
  const prototype = WebSocket.prototype;
  const sendDescriptor = Object.getOwnPropertyDescriptor(prototype, 'send');
  const addDescriptor = Object.getOwnPropertyDescriptor(
    prototype,
    'addEventListener',
  );
  if (!sendDescriptor) throw new Error('WebSocket send descriptor is missing');
  const originalSend = prototype.send;
  const originalAdd = prototype.addEventListener;
  const originalRemove = prototype.removeEventListener;
  const entries: { value: Record<string, unknown>; bytes: number }[] = [];
  const sockets = new Map<WebSocket, () => void>();
  const identities = new WeakMap<WebSocket, number>();
  // Reserve room for snapshot metadata and JSON array separators.
  const maxBytes = 256 * 1024 - 4096;
  let retainedBytes = 0,
    droppedEntries = 0,
    skippedFrames = 0,
    observationErrors = 0,
    nextSocketId = 0,
    stopped = false;
  const timing = () => ({
    timeOrigin: performance.timeOrigin,
    now: performance.now(),
    focused: document.hasFocus(),
    visibility: document.visibilityState,
  });
  const record = (value: Record<string, unknown>) => {
    if (stopped) return;
    const entry = { ...timing(), ...value };
    const bytes = new TextEncoder().encode(JSON.stringify(entry)).byteLength;
    if (bytes > maxBytes) {
      droppedEntries++;
      return;
    }
    while (entries.length >= 512 || retainedBytes + bytes > maxBytes) {
      retainedBytes -= entries.shift()!.bytes;
      droppedEntries++;
    }
    entries.push({ value: entry, bytes });
    retainedBytes += bytes;
  };
  const object = (value: unknown): Record<string, unknown> | null =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  const id = (value: unknown) =>
    typeof value === 'string' &&
    /^[A-Za-z0-9_-][A-Za-z0-9._:-]{0,511}$/.test(value)
      ? value
      : null;
  const seq = (value: unknown) =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
      ? value
      : null;
  const count = (value: unknown) => {
    const record = object(value);
    return record ? Object.keys(record).length : 0;
  };
  const gesture = (value: unknown) => {
    const item = object(value);
    if (!item) return null;
    return {
      id: id(item.id),
      seq: seq(item.seq),
      kind:
        typeof item.kind === 'string' && item.kind.length <= 64
          ? item.kind
          : null,
      overrideCount: count(item.overrides),
      sceneOverrideCount: count(item.sceneOverrides),
      pageScenes: Array.isArray(item.pageScenes)
        ? item.pageScenes.slice(0, 64).map((value) => {
            const page = object(value);
            return {
              pageId: id(page?.pageId),
              overrideCount: count(object(page?.scene)?.overrides),
            };
          })
        : [],
    };
  };
  const state = (value: unknown) => {
    const item = object(value);
    if (!item) return null;
    return {
      seq: seq(item.seq),
      views: Array.isArray(item.views)
        ? item.views.slice(0, 16).map((value) => {
            const view = object(value);
            return {
              viewId: id(view?.viewId),
              pageId: id(view?.pageId),
              gesture: gesture(view?.gesture),
              pendingGestures: Array.isArray(view?.pendingGestures)
                ? view.pendingGestures.slice(0, 8).map((value) => {
                    const pending = object(value);
                    return {
                      pageId: id(pending?.pageId),
                      gesture: gesture(pending?.gesture),
                    };
                  })
                : [],
            };
          })
        : [],
    };
  };
  const participant = (value: unknown) => {
    const item = object(value);
    return { connectionId: id(item?.connectionId), state: state(item?.state) };
  };
  const observeFrame = (
    socketId: number,
    direction: 'send' | 'message',
    data: unknown,
  ) => {
    // Document updates, auth, socket URLs and raw frames are never retained.
    // No binary decode or asynchronous Blob read can change delivery ordering.
    if (typeof data !== 'string' || data.length > 1024 * 1024) {
      skippedFrames++;
      return;
    }
    let value: unknown;
    try {
      value = JSON.parse(data);
    } catch {
      skippedFrames++;
      return;
    }
    const frame = object(value);
    if (frame?.kind !== 'collaboration' || frame.version !== 1) return;
    let summary: Record<string, unknown>;
    switch (frame.event) {
      case 'snapshot':
        summary = {
          event: 'snapshot',
          clock: seq(frame.clock),
          participants: Array.isArray(frame.participants)
            ? frame.participants.slice(0, 64).map(participant)
            : [],
        };
        break;
      case 'upsert':
        summary = {
          event: 'upsert',
          clock: seq(frame.clock),
          participant: participant(frame.participant),
        };
        break;
      case 'leave':
        summary = {
          event: 'leave',
          clock: seq(frame.clock),
          connectionId: id(frame.connectionId),
        };
        break;
      case 'receipt': {
        const receipt = object(frame.receipt);
        summary = {
          event: 'receipt',
          clock: seq(frame.clock),
          viewId: id(receipt?.viewId),
          gestureId: id(receipt?.gestureId),
          serverSeq: seq(receipt?.serverSeq),
          generation: seq(receipt?.generation),
        };
        break;
      }
      case 'finish':
        summary = {
          event: 'finish',
          viewId: id(frame.viewId),
          gestureId: id(frame.gestureId),
          serverSeq: seq(frame.serverSeq),
          generation: seq(frame.generation),
        };
        break;
      default:
        if (frame.event !== undefined) return;
        summary = { event: 'state', state: state(frame.state) };
    }
    record({ type: 'collaboration', socketId, direction, ...summary });
  };
  const attach = (socket: WebSocket): number | null => {
    const known = identities.get(socket);
    if (known !== undefined) return known;
    if (stopped || sockets.size >= 64 || !(socket instanceof WebSocket))
      return null;
    const socketId = ++nextSocketId;
    identities.set(socket, socketId);
    const onOpen = () =>
      record({ type: 'socket-open', socketId, direction: 'lifecycle' });
    const onMessage = (event: Event) => {
      try {
        if (event instanceof MessageEvent)
          observeFrame(socketId, 'message', event.data);
      } catch {
        observationErrors++;
      }
    };
    const onError = () =>
      record({ type: 'socket-error', socketId, direction: 'lifecycle' });
    const onClose = (event: Event) => {
      try {
        record({
          type: 'socket-close',
          socketId,
          direction: 'lifecycle',
          code: event instanceof CloseEvent ? event.code : null,
          wasClean: event instanceof CloseEvent ? event.wasClean : null,
        });
      } finally {
        detach();
        sockets.delete(socket);
      }
    };
    const detach = () => {
      originalRemove.call(socket, 'open', onOpen);
      originalRemove.call(socket, 'message', onMessage);
      originalRemove.call(socket, 'close', onClose);
      originalRemove.call(socket, 'error', onError);
    };
    sockets.set(socket, detach);
    originalAdd.call(socket, 'open', onOpen);
    originalAdd.call(socket, 'message', onMessage);
    originalAdd.call(socket, 'close', onClose);
    originalAdd.call(socket, 'error', onError);
    record({
      type: 'socket-observed',
      socketId,
      direction: 'lifecycle',
      readyState: socket.readyState,
    });
    return socketId;
  };
  const send = function (
    this: WebSocket,
    ...args: Parameters<WebSocket['send']>
  ) {
    // Call the original first: preserve receiver, arguments, return value and throws.
    const result = originalSend.apply(this, args);
    try {
      const socketId = attach(this);
      if (socketId !== null) observeFrame(socketId, 'send', args[0]);
    } catch {
      observationErrors++;
    }
    return result;
  };
  const add = function (
    this: WebSocket,
    ...args: Parameters<WebSocket['addEventListener']>
  ) {
    const result = originalAdd.apply(this, args);
    // The product registers listeners before open. This observes open and incoming
    // frames even before first send, without replacing the WebSocket constructor.
    try {
      if (this instanceof WebSocket) attach(this);
    } catch {
      observationErrors++;
    }
    return result;
  };
  const onFocus = (event: Event) =>
    record({ type: event.type, direction: 'focus' });
  const snapshot = () => ({
    installed: true,
    stopped,
    ...timing(),
    limits: {
      entries: 512,
      bytes: 256 * 1024,
      activeSockets: 64,
      parsedStringCharacters: 1024 * 1024,
    },
    retainedBytes,
    droppedEntries,
    skippedFrames,
    observationErrors,
    events: entries.map((entry) => entry.value),
  });
  const stop = () => {
    stopped = true;
    try {
      if (Object.getOwnPropertyDescriptor(prototype, 'send')?.value === send)
        Object.defineProperty(prototype, 'send', sendDescriptor);
      if (
        Object.getOwnPropertyDescriptor(prototype, 'addEventListener')
          ?.value === add
      ) {
        if (addDescriptor)
          Object.defineProperty(prototype, 'addEventListener', addDescriptor);
        else Reflect.deleteProperty(prototype, 'addEventListener');
      }
    } finally {
      for (const detach of sockets.values()) detach();
      sockets.clear();
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    }
    return snapshot();
  };
  try {
    Object.defineProperty(prototype, 'send', {
      ...sendDescriptor,
      value: send,
    });
    Object.defineProperty(prototype, 'addEventListener', {
      configurable: true,
      enumerable: false,
      writable: true,
      ...addDescriptor,
      value: add,
    });
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    Reflect.set(window, key, { snapshot, stop });
  } catch (error) {
    stop();
    throw error;
  }
}

/** Optional E2E observation only; callers own persistence and lifetime. */
export async function observeCollaborationWire(
  driver: TeamsBrowser,
  options: { preload?: boolean } = {},
) {
  // tsx may emit __name calls inside serialized functions. Supply the same
  // identity shim as WDIO execute, including in the BiDi preload context.
  const declaration = `() => { const __name = (value) => value; (${installWireJournal.toString()})(); }`;
  let preload: string | undefined;
  try {
    if (options.preload) {
      const result = await driver.scriptAddPreloadScript({
        contexts: [await driver.getWindowHandle()],
        functionDeclaration: declaration,
      });
      preload = result.script;
    } else {
      await driver.execute(`return (${declaration})();`);
    }
  } catch (error) {
    if (preload) await driver.scriptRemovePreloadScript({ script: preload });
    throw error;
  }
  return {
    snapshot: () =>
      driver.execute(() => {
        const journal: WireJournal | undefined = Reflect.get(
          window,
          '__crystalE2ECollaborationWireEvidence',
        );
        return (
          journal?.snapshot() ?? {
            installed: false,
            timeOrigin: performance.timeOrigin,
            now: performance.now(),
            focused: document.hasFocus(),
            visibility: document.visibilityState,
          }
        );
      }),
    async stop() {
      let evidence: unknown;
      let preloadRemovalFailed = false;
      try {
        evidence = await driver.execute(() => {
          const key = '__crystalE2ECollaborationWireEvidence';
          const journal: WireJournal | undefined = Reflect.get(window, key);
          try {
            return journal?.stop() ?? { installed: false };
          } finally {
            Reflect.deleteProperty(window, key);
          }
        });
      } finally {
        if (preload) {
          try {
            await driver.scriptRemovePreloadScript({ script: preload });
          } catch {
            preloadRemovalFailed = true;
          }
        }
      }
      // A preload cleanup failure must not discard the final journal.
      return preloadRemovalFailed
        ? { evidence, preloadRemovalFailed }
        : evidence;
    },
  };
}
