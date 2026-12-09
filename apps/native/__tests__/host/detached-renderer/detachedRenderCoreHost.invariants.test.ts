import type { SceneGraph } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import type {
  FrozenSceneResourceSourceV1,
  SceneRasterizerHostSessionV1,
  SceneRasterizerViewportV1,
} from '@repo/renderer';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import {
  createDetachedRenderCoreHostNative,
  createDetachedRenderCoreExportChannel,
  type DetachedRenderCoreHostNativeDependencies,
} from '../../../src/host/detached-renderer/createDetachedRenderCoreHost.native';
import { DETACHED_RENDERER_COMMANDS } from '../../../src/host/detached-renderer/detachedRendererWire';

const IDENTITY = Object.freeze({
  rendererId: 'render-core',
  buildId: `sha256:${'a'.repeat(64)}`,
  backend: 'metal-offscreen',
  colorProfile: 'srgb',
});

const VIEWPORT: SceneRasterizerViewportV1 = Object.freeze({
  width: 8,
  height: 4,
  scale: 2,
  contentsOnly: true,
  background: Object.freeze({ kind: 'transparent' }),
  maxOutputBytes: 1_000_000,
});

const SOURCE = Object.freeze({
  kind: 'frozen',
  getFont: () => undefined,
  getFontById: () => undefined,
  getImage: () => undefined,
  listFonts: () => [],
  listImages: () => [],
  listPrograms: () => [],
}) as FrozenSceneResourceSourceV1;

const EMPTY_REPORT = Object.freeze({ outcomes: Object.freeze([]) });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

function observeAsyncOwnership() {
  type AbortListener = EventListenerOrEventListenerObject;
  const active = new Map<AbortSignal, Set<AbortListener>>();
  const originalAdd = AbortSignal.prototype.addEventListener;
  const originalRemove = AbortSignal.prototype.removeEventListener;
  const add = vi
    .spyOn(AbortSignal.prototype, 'addEventListener')
    .mockImplementation(function (
      this: AbortSignal,
      type: string,
      listener: AbortListener,
      options?: boolean | AddEventListenerOptions,
    ) {
      if (type === 'abort') {
        const listeners = active.get(this) ?? new Set<AbortListener>();
        listeners.add(listener);
        active.set(this, listeners);
      }
      originalAdd.call(this, type, listener, options);
    });
  const remove = vi
    .spyOn(AbortSignal.prototype, 'removeEventListener')
    .mockImplementation(function (
      this: AbortSignal,
      type: string,
      listener: AbortListener,
      options?: boolean | EventListenerOptions,
    ) {
      if (type === 'abort') {
        const listeners = active.get(this);
        listeners?.delete(listener);
        if (listeners?.size === 0) active.delete(this);
      }
      originalRemove.call(this, type, listener, options);
    });

  return {
    activeAbortListeners(): number {
      let count = 0;
      for (const listeners of active.values()) count += listeners.size;
      return count;
    },
    restore(): void {
      add.mockRestore();
      remove.mockRestore();
    },
  };
}

interface CleanupRecord {
  readonly dispose: ReturnType<typeof vi.fn>;
  throwOnDispose: boolean;
}

function harness() {
  const calls: Array<readonly [string, unknown]> = [];
  const decoders: CleanupRecord[] = [];
  const serializers: CleanupRecord[] = [];
  const composers: Array<{ compose: ReturnType<typeof vi.fn> }> = [];
  const waitGates = new Map<string, ReturnType<typeof deferred<unknown>>>();
  const exportGates = new Map<string, ReturnType<typeof deferred<unknown>>>();
  let createGate: ReturnType<typeof deferred<void>> | null = null;
  let nextSession = 1;
  let lastIssuedSession = '0';

  const invoke = vi.fn(
    async (command: string, args?: unknown): Promise<unknown> => {
      calls.push([command, args]);
      if (command === DETACHED_RENDERER_COMMANDS.createSession) {
        const sessionId = String(nextSession++);
        lastIssuedSession = sessionId;
        const gate = createGate;
        createGate = null;
        if (gate) await gate.promise;
        return { sessionId, renderer: IDENTITY };
      }
      const sessionId =
        typeof args === 'object' && args !== null && 'sessionId' in args
          ? String((args as { sessionId: unknown }).sessionId)
          : new DataView((args as Uint8Array).buffer)
              .getBigUint64(0, true)
              .toString();
      switch (command) {
        case DETACHED_RENDERER_COMMANDS.destroySession:
          return { destroyed: true };
        case DETACHED_RENDERER_COMMANDS.sealResources:
        case DETACHED_RENDERER_COMMANDS.resizeSurface:
        case DETACHED_RENDERER_COMMANDS.setViewport:
        case DETACHED_RENDERER_COMMANDS.setBackground:
          return undefined;
        case DETACHED_RENDERER_COMMANDS.applyDeltas:
          return 0;
        case DETACHED_RENDERER_COMMANDS.nodeExportGeometry:
          return {
            deviceLeft: 0,
            deviceTop: 0,
            deviceWidth: 16,
            deviceHeight: 8,
          };
        case DETACHED_RENDERER_COMMANDS.waitUntilFull: {
          const gate = waitGates.get(sessionId);
          if (gate) return gate.promise;
          return { status: 'full', frames: 1, elapsedMs: 0.5 };
        }
        case DETACHED_RENDERER_COMMANDS.exportNode: {
          const gate = exportGates.get(sessionId);
          if (gate) return gate.promise;
          return new Uint8Array([1, 2, 3, Number(sessionId)]);
        }
        default:
          throw new Error(`unexpected ${command}`);
      }
    },
  );

  const dependencies: Partial<DetachedRenderCoreHostNativeDependencies> = {
    invoke,
    createResourceDecoder: () => {
      const record: CleanupRecord = {
        throwOnDispose: false,
        dispose: vi.fn(() => {
          if (record.throwOnDispose) throw new Error('decoder-first');
        }),
      };
      decoders.push(record);
      return {
        decode: vi.fn(async () => ({
          acknowledgements: Object.freeze([]),
          fonts: Object.freeze([]),
          images: Object.freeze([]),
        })),
        dispose: record.dispose,
      };
    },
    createLocalScene: () => Object.freeze({ kind: 'scene' }),
    createSerializer: () => {
      const record: CleanupRecord = {
        throwOnDispose: false,
        dispose: vi.fn(() => {
          if (record.throwOnDispose) throw new Error('serializer-second');
        }),
      };
      serializers.push(record);
      return {
        serializeBulk: () => new Uint8Array([71, 76, 90, 68]).buffer,
        resolveFontId: () => 31,
        resolveAssetId: () => 41,
        internedId: (id: string) => (id === 'root' ? 11 : undefined),
        dispose: record.dispose,
      };
    },
    createExportChannel: createDetachedRenderCoreExportChannel,
    createPngComposer: () => {
      const composer = {
        compose: vi.fn(async () =>
          Object.freeze({
            pngBytes: new Uint8Array([137, 80, 78, 71]),
            width: 16,
            height: 8,
            diagnostics: Object.freeze([]),
          }),
        ),
      };
      composers.push(composer);
      return composer;
    },
    createTextMeasurementCore: () => ({
      registerFont: vi.fn(),
      textLayoutMetrics: vi.fn(() => null),
      whenReady: vi.fn(async () => undefined),
      teardown: vi.fn(),
    }),
    prepareCandidateGeometry: () => ({ ok: true }),
    now: () => 0,
  };

  return {
    factory: createDetachedRenderCoreHostNative(dependencies),
    calls,
    decoders,
    serializers,
    composers,
    waitGates,
    exportGates,
    deferNextCreate(): ReturnType<typeof deferred<void>> {
      createGate = deferred<void>();
      return createGate;
    },
    lastIssuedSession: () => lastIssuedSession,
  };
}

type Stage =
  | 'created'
  | 'resources'
  | 'applied'
  | 'full'
  | 'exported'
  | 'composed'
  | 'terminal'
  | 'disposed';

interface Slot {
  readonly session: SceneRasterizerHostSessionV1;
  readonly initial: AbortController;
  readonly graph: SceneGraph;
  readonly sessionId: string;
  readonly decoder: CleanupRecord;
  serializer?: CleanupRecord;
  stage: Stage;
  bytes?: Uint8Array;
}

const ACTION_KINDS = [
  'create',
  'register',
  'apply',
  'wait',
  'export',
  'compose',
  'abort',
  'dispose',
  'cleanup-error',
  'late-create',
  'late-wait',
  'late-export',
] as const;

type ActionKind = (typeof ACTION_KINDS)[number];
interface Action {
  readonly kind: ActionKind;
  readonly slot: 0 | 1;
}

const actionArbitrary = fc.record({
  kind: fc.constantFrom(...ACTION_KINDS),
  slot: fc.integer({ min: 0, max: 1 }).map((value) => value as 0 | 1),
});

function commandsForSession(
  calls: readonly (readonly [string, unknown])[],
  sessionId: string,
): string[] {
  return calls
    .filter(([, args]) => {
      if (args instanceof Uint8Array) {
        return (
          new DataView(args.buffer).getBigUint64(0, true).toString() ===
          sessionId
        );
      }
      return (
        typeof args === 'object' &&
        args !== null &&
        'sessionId' in args &&
        String((args as { sessionId: unknown }).sessionId) === sessionId
      );
    })
    .map(([command]) => command);
}

function assertProtocol(commands: readonly string[]): void {
  const ordered = [
    DETACHED_RENDERER_COMMANDS.sealResources,
    DETACHED_RENDERER_COMMANDS.resizeSurface,
    DETACHED_RENDERER_COMMANDS.setViewport,
    DETACHED_RENDERER_COMMANDS.setBackground,
    DETACHED_RENDERER_COMMANDS.applyDeltas,
    DETACHED_RENDERER_COMMANDS.nodeExportGeometry,
    DETACHED_RENDERER_COMMANDS.waitUntilFull,
    DETACHED_RENDERER_COMMANDS.exportNode,
  ];
  let previous = -1;
  for (const command of ordered) {
    const index = commands.indexOf(command);
    expect(
      commands.filter((entry) => entry === command).length,
    ).toBeLessThanOrEqual(1);
    if (index >= 0) {
      expect(index).toBeGreaterThan(previous);
      previous = index;
    }
  }
  const destroy = commands.indexOf(DETACHED_RENDERER_COMMANDS.destroySession);
  expect(
    commands.filter(
      (command) => command === DETACHED_RENDERER_COMMANDS.destroySession,
    ),
  ).toHaveLength(destroy >= 0 ? 1 : 0);
  if (destroy >= 0) expect(destroy).toBe(commands.length - 1);
}

async function rejection(work: Promise<unknown>): Promise<void> {
  await expect(work).rejects.toBeDefined();
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 6; index += 1) await Promise.resolve();
}

describe('detached native host state-machine properties', () => {
  it('50 random two-session traces preserve ordering, terminal cleanup, isolation, and late-reply safety', async () => {
    vi.useFakeTimers();
    const ownership = observeAsyncOwnership();
    try {
      const runTrace = async (actions: readonly Action[]) => {
        const fakes = harness();
        const slots: Array<Slot | undefined> = [undefined, undefined];

        try {
          for (const action of actions) {
            const target = slots[action.slot];
            const other = slots[action.slot === 0 ? 1 : 0];
            const otherCommandsBefore = other
              ? commandsForSession(fakes.calls, other.sessionId).length
              : 0;

            switch (action.kind) {
              case 'create':
                if (!target) {
                  const initial = new AbortController();
                  const session = await fakes.factory.createSession(
                    initial.signal,
                  );
                  const graph = createStandaloneSceneGraph();
                  slots[action.slot] = {
                    session,
                    initial,
                    graph,
                    sessionId: fakes.lastIssuedSession(),
                    decoder: fakes.decoders.at(-1)!,
                    stage: 'created',
                  };
                  const root = createTestNode('frame', {
                    transform: {
                      width: VIEWPORT.width,
                      height: VIEWPORT.height,
                    },
                  });
                  root.id = 'root';
                  graph.addNode(root);
                }
                break;
              case 'register':
                if (target) {
                  const work = Promise.resolve(
                    target.session.readiness.registerResources({
                      graph: target.graph,
                      requiredResources: [],
                      source: SOURCE,
                      signal: new AbortController().signal,
                      remainingMs: 100,
                    }),
                  );
                  if (target.stage === 'created') {
                    await work;
                    target.serializer = fakes.serializers.at(-1)!;
                    target.stage = 'resources';
                  } else {
                    await rejection(work);
                  }
                }
                break;
              case 'apply':
                if (target) {
                  if (target.stage === 'resources') {
                    await target.session.readiness.prepareGeometry({
                      signal: new AbortController().signal,
                      remainingMs: 100,
                    });
                  }
                  const work = Promise.resolve(
                    target.session.readiness.applySnapshot({
                      selection: { rootIds: ['root'] },
                      viewport: VIEWPORT,
                      signal: new AbortController().signal,
                      remainingMs: 100,
                    }),
                  );
                  if (target.stage === 'resources') {
                    await work;
                    target.stage = 'applied';
                  } else {
                    await rejection(work);
                  }
                }
                break;
              case 'wait':
                if (target) {
                  const work = Promise.resolve(
                    target.session.readiness.settleRender({
                      budget: { maxFrames: 2, maxWallTimeMs: 100 },
                      signal: new AbortController().signal,
                    }),
                  );
                  if (target.stage === 'applied') {
                    await work;
                    target.stage = 'full';
                  } else {
                    await rejection(work);
                  }
                }
                break;
              case 'export':
                if (target) {
                  const work = Promise.resolve(
                    target.session.capture.exportChannel.exportNode('root', {
                      scale: 2,
                      format: 'png',
                      contentsOnly: true,
                      bounds: { width: 8, height: 4 },
                    }),
                  );
                  if (target.stage === 'full') {
                    const result = await work;
                    expect(result).toMatchObject({ ok: true });
                    if (
                      typeof result === 'object' &&
                      result !== null &&
                      'ok' in result &&
                      result.ok
                    ) {
                      target.bytes = new Uint8Array(result.bytes);
                    }
                    target.stage = 'exported';
                  } else {
                    await rejection(work);
                  }
                }
                break;
              case 'compose':
                if (target) {
                  const work = Promise.resolve(
                    target.session.capture.composePng(
                      target.bytes
                        ? [
                            {
                              rootId: 'root',
                              pngBytes: target.bytes,
                              report: EMPTY_REPORT,
                            },
                          ]
                        : [],
                      VIEWPORT,
                      new AbortController().signal,
                    ),
                  );
                  if (target.stage === 'exported') {
                    await work;
                    target.stage = 'composed';
                  } else {
                    await rejection(work);
                  }
                }
                break;
              case 'abort':
                if (
                  target &&
                  !['terminal', 'disposed'].includes(target.stage)
                ) {
                  target.initial.abort();
                  target.stage = 'terminal';
                  await flushMicrotasks();
                  expect(target.decoder.dispose).toHaveBeenCalledOnce();
                }
                break;
              case 'dispose':
                if (target && target.stage !== 'disposed') {
                  await target.session.dispose().catch(() => undefined);
                  target.stage = 'disposed';
                }
                break;
              case 'cleanup-error':
                if (
                  target &&
                  !['terminal', 'disposed'].includes(target.stage)
                ) {
                  target.decoder.throwOnDispose = true;
                  if (target.serializer)
                    target.serializer.throwOnDispose = true;
                  await expect(target.session.dispose()).rejects.toThrow(
                    'decoder-first',
                  );
                  target.stage = 'disposed';
                  if (target.serializer)
                    expect(target.serializer.dispose).toHaveBeenCalledOnce();
                }
                break;
              case 'late-create':
                if (!target) {
                  const gate = fakes.deferNextCreate();
                  const initial = new AbortController();
                  const work = Promise.resolve(
                    fakes.factory.createSession(initial.signal),
                  );
                  initial.abort();
                  await rejection(work);
                  const lateId = fakes.lastIssuedSession();
                  gate.resolve();
                  await flushMicrotasks();
                  expect(
                    commandsForSession(fakes.calls, lateId).filter(
                      (command) =>
                        command === DETACHED_RENDERER_COMMANDS.destroySession,
                    ),
                  ).toHaveLength(1);
                }
                break;
              case 'late-wait':
                if (target?.stage === 'applied') {
                  const gate = deferred<unknown>();
                  fakes.waitGates.set(target.sessionId, gate);
                  const signal = new AbortController();
                  const work = Promise.resolve(
                    target.session.readiness.settleRender({
                      budget: { maxFrames: 2, maxWallTimeMs: 100 },
                      signal: signal.signal,
                    }),
                  );
                  signal.abort();
                  await rejection(work);
                  gate.resolve({ status: 'full', frames: 1, elapsedMs: 1 });
                  target.stage = 'terminal';
                  await flushMicrotasks();
                  expect(target.decoder.dispose).toHaveBeenCalledOnce();
                }
                break;
              case 'late-export':
                if (target?.stage === 'full') {
                  const gate = deferred<unknown>();
                  fakes.exportGates.set(target.sessionId, gate);
                  const signal = new AbortController();
                  const work = Promise.resolve(
                    target.session.capture.exportChannel.exportNode('root', {
                      scale: 2,
                      format: 'png',
                      contentsOnly: true,
                      bounds: { width: 8, height: 4 },
                      signal: signal.signal,
                    }),
                  );
                  signal.abort();
                  await rejection(work);
                  gate.resolve(new Uint8Array([9, 9, 9]));
                  target.stage = 'terminal';
                  await flushMicrotasks();
                  expect(target.decoder.dispose).toHaveBeenCalledOnce();
                }
                break;
            }

            if (other) {
              expect(
                commandsForSession(fakes.calls, other.sessionId),
              ).toHaveLength(otherCommandsBefore);
            }
            for (const slot of slots) {
              if (!slot) continue;
              const commands = commandsForSession(fakes.calls, slot.sessionId);
              assertProtocol(commands);
              expect(
                slot.decoder.dispose.mock.calls.length,
              ).toBeLessThanOrEqual(1);
              if (slot.serializer) {
                expect(
                  slot.serializer.dispose.mock.calls.length,
                ).toBeLessThanOrEqual(1);
              }
              if (slot.stage === 'terminal' || slot.stage === 'disposed') {
                expect(slot.decoder.dispose).toHaveBeenCalledOnce();
                if (slot.serializer)
                  expect(slot.serializer.dispose).toHaveBeenCalledOnce();
                expect(
                  commands.filter(
                    (command) =>
                      command === DETACHED_RENDERER_COMMANDS.destroySession,
                  ),
                ).toHaveLength(1);
              }
            }
            expect(ownership.activeAbortListeners()).toBe(
              slots.filter(
                (slot) =>
                  slot && !['terminal', 'disposed'].includes(slot.stage),
              ).length,
            );
            expect(vi.getTimerCount()).toBe(0);
          }
        } finally {
          for (const slot of slots) {
            if (!slot) continue;
            await slot.session.dispose().catch(() => undefined);
            slot.graph.destroy();
          }
        }

        for (const slot of slots) {
          if (!slot) continue;
          expect(slot.decoder.dispose).toHaveBeenCalledOnce();
          if (slot.serializer)
            expect(slot.serializer.dispose).toHaveBeenCalledOnce();
          assertProtocol(commandsForSession(fakes.calls, slot.sessionId));
        }
        expect(ownership.activeAbortListeners()).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
      };
      await fc.assert(
        fc.asyncProperty(
          fc.array(actionArbitrary, { maxLength: 24 }),
          runTrace,
        ),
        { numRuns: 50 },
      );
    } finally {
      ownership.restore();
      vi.useRealTimers();
    }
  });
});
