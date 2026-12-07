import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import React, { useRef } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import { createPageCanvasSession } from '@repo/product/editor-engine';
import {
  installClientHost,
  type NativeRenderCoreHost,
} from '@repo/product/platform';
import { __resetForMeasurement } from '@repo/product/testing';
import { useMountEffect } from '@repo/shared/react';
import {
  EditorSpaceProvider,
  useEditorSpace,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import { useCanvasEngine } from '@/features/editor/core/workspace/useCanvasEngine';
import {
  createTauriRenderCoreHost,
  type TauriHostOptions,
} from '../../src/host/tauriRenderCoreHost';
import {
  CanvasTraceRecorder,
  CausalContextStore,
  decodeTraceProducerId,
} from '@repo/renderer/render-core/trace';
import type { NativeInvokeTimingEvent } from '../../src/host/render-core/NativeInvokeQueue';
import { createNativeTextMeasurementCore } from '../../src/host/render-core/textMeasurementCore';
import {
  canvasMemoryWorkload,
  capturedFrameRecords,
  capturedMemoryResources,
} from './_canvasMemoryExperiment';
import { seedMemoryDocument, memorySourceHash } from './_canvasMemorySources';
import { FRAME_RECORD } from '../../src/host/render-core/nativeFrameCodec';
import { IDBFactory } from 'fake-indexeddb';

const storage = vi.hoisted(() => {
  const make = (): Storage => {
    const data = new Map<string, string>();
    return {
      get length() {
        return data.size;
      },
      key: (i) => [...data.keys()][i] ?? null,
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => {
        data.set(key, String(value));
      },
      removeItem: (key) => {
        data.delete(key);
      },
      clear: () => data.clear(),
    };
  };
  for (const target of [globalThis, window])
    for (const key of ['localStorage', 'sessionStorage'])
      Object.defineProperty(target, key, { configurable: true, value: make() });
  return true;
});
void storage;
const root = resolve(process.cwd(), '../..');
const controls = [
  'base-host-8474',
  'independent-current',
  'production-reference',
  'production-reference-instrument-off',
] as const;
const relationships = [
  'same-page',
  'different-pages',
  'different-documents',
] as const;
// Ordinary tests require neither ignored BASE bundles nor audit output. Explicit
// captures use a unique batch directory and exclusive writes, preserving prior evidence.
const capture = process.env.CRY273_CAPTURE_FIXTURES === '1';
const batchId = process.env.CRY273_TRANSPORT_BATCH_ID;
const measured = process.env.CRY273_TRANSPORT_MODE === 'measure';
const injectSemanticFailure =
  process.env.CRY273_INJECT_SEMANTIC_FAILURE === '1';
const injectIORejection = process.env.CRY273_INJECT_IO_REJECTION === '1';
if (injectSemanticFailure && injectIORejection)
  throw new Error('Select exactly one failure qualification');
if ((injectSemanticFailure || injectIORejection) && (!capture || measured))
  throw new Error('Failure qualification requires an untimed explicit capture');
if (
  (capture && (!batchId || !/^[a-z0-9-]+$/.test(batchId))) ||
  (measured && !capture)
)
  throw new Error(
    'Explicit capture requires a unique batch id; measurement requires capture',
  );
const availableControls = capture ? controls : controls.slice(1);
const selectedControls =
  process.env.CRY273_TRANSPORT_BASELINE_ONLY === '1'
    ? [controls[0]]
    : availableControls;
const cases = measured
  ? Array.from({ length: 8 }, (_, index) => index - 2).flatMap((round) =>
      (round % 2 === 0
        ? selectedControls
        : [...selectedControls].reverse()
      ).flatMap((control) =>
        relationships.map((relationship) => ({ relationship, control, round })),
      ),
    )
  : relationships.flatMap((relationship) =>
      availableControls.map((control) => ({ relationship, control, round: 0 })),
    );
type Geometry = {
  width: number;
  height: number;
  x: number;
  y: number;
  scale: number;
  visible: boolean;
};
type Owned = ReturnType<typeof createPageCanvasSession>;
const disposers: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  cleanup();
  for (const release of disposers.splice(0).reverse()) await release();
  vi.unstubAllGlobals();
  __resetForMeasurement();
});

function RuntimeCanvas({
  owned,
  index,
  dimensions,
}: {
  owned: Owned;
  index: number;
  dimensions: Geometry[];
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useCanvasEngine(ref, owned.session.signal, owned.session);
  return (
    <div
      id={`resource-output-${index}`}
      ref={(node) => {
        ref.current = node;
        if (!node) return;
        const rectangle = () => {
          const g = dimensions[index]!;
          const left =
            index === 0 || !dimensions[0]!.visible ? 0 : dimensions[0]!.width;
          return {
            x: left,
            y: 0,
            left,
            top: 0,
            width: g.width,
            height: g.height,
            right: left + g.width,
            bottom: g.height,
            toJSON: () => ({}),
          };
        };
        node.getBoundingClientRect = rectangle;
        Object.defineProperties(node, {
          clientWidth: {
            configurable: true,
            get: () => dimensions[index]!.width,
          },
          clientHeight: {
            configurable: true,
            get: () => dimensions[index]!.height,
          },
        });
      }}
    />
  );
}
function BudgetControl({
  mode,
  publish,
}: {
  mode: (typeof controls)[number];
  publish: (value: NonNullable<ReturnType<typeof useEditorSpace>>) => void;
}) {
  const space = useEditorSpace();
  useMountEffect(() => {
    if (!space) throw new Error('actual editor space missing');
    if (mode === 'independent-current')
      space.resourceBudgets.configure({ mode: 'independent-reference' });
    publish(space);
  });
  return null;
}
function canonical(document: WorkspaceDoc) {
  return JSON.stringify(
    document.getPages().map((page) => ({
      id: page.id,
      nodes: page.sceneGraph
        .getRootIds()
        .map((id) => page.sceneGraph.getNode(id)),
    })),
  );
}

it.each(cases)(
  'qualifies actual production attachment $relationship / $control / round $round through ordinary I/O',
  async ({ relationship, control, round }) => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('devicePixelRatio', 1);
    vi.stubGlobal('innerWidth', 1200);
    vi.stubGlobal('innerHeight', 800);
    const stylesheet = await readFile(
      createRequire(resolve(root, 'apps/native/package.json')).resolve(
        '@repo/product/styles.css',
      ),
      'utf8',
    );
    const selection = stylesheet.match(/--selection:\s*([^;]+);/)?.[1];
    if (!selection)
      throw new Error('published product stylesheet lacks selection token');
    const previousSelection =
      document.documentElement.style.getPropertyValue('--selection');
    document.documentElement.style.setProperty('--selection', selection);
    disposers.push(() => {
      if (previousSelection)
        document.documentElement.style.setProperty(
          '--selection',
          previousSelection,
        );
      else document.documentElement.style.removeProperty('--selection');
    });

    let networkAttempts = 0;
    vi.stubGlobal(
      'XMLHttpRequest',
      class {
        constructor() {
          networkAttempts++;
          throw new Error('unexpected remote request');
        }
      },
    );
    let clock = 0,
      nextFrame = 0;
    const frames = new Map<number, FrameRequestCallback>();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++nextFrame, callback);
      return nextFrame;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    const observers = new Set<{
      callback: ResizeObserverCallback;
      nodes: Set<Element>;
    }>();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        readonly entry: {
          callback: ResizeObserverCallback;
          nodes: Set<Element>;
        };
        constructor(callback: ResizeObserverCallback) {
          this.entry = { callback, nodes: new Set() };
          observers.add(this.entry);
        }
        observe(node: Element) {
          this.entry.nodes.add(node);
        }
        unobserve(node: Element) {
          this.entry.nodes.delete(node);
        }
        disconnect() {
          observers.delete(this.entry);
        }
      },
    );
    const originalCanvasRect =
      HTMLCanvasElement.prototype.getBoundingClientRect;
    HTMLCanvasElement.prototype.getBoundingClientRect = function () {
      return this.parentElement!.getBoundingClientRect();
    };
    disposers.push(() => {
      HTMLCanvasElement.prototype.getBoundingClientRect = originalCanvasRect;
    });
    const frame = () => {
      clock = measured ? performance.now() : clock + 16;
      const batch = [...frames.values()];
      frames.clear();
      act(() => batch.forEach((callback) => callback(clock)));
    };
    const resize = () => {
      act(() => {
        for (const observer of observers)
          observer.callback(
            [...observer.nodes].map(
              (target) =>
                ({
                  target,
                  contentRect: target.getBoundingClientRect(),
                }) as ResizeObserverEntry,
            ),
            {} as ResizeObserver,
          );
      });
      frame();
    };
    const left = await WorkspaceDoc.createEphemeral({
      workspaceId: `shared-${relationship}-left`,
      workspaceName: 'Left',
      clientId: 1,
    });
    disposers.push(() => left.destroy());
    const leftPage = left.getPages()[0]!.id;
    const first = await seedMemoryDocument(left, leftPage);
    const right =
      relationship === 'different-documents'
        ? await WorkspaceDoc.createEphemeral({
            workspaceId: 'shared-right',
            workspaceName: 'Right',
            clientId: 2,
          })
        : left;
    if (right !== left) disposers.push(() => right.destroy());
    const rightPage =
      relationship === 'same-page'
        ? leftPage
        : relationship === 'different-pages'
          ? right.addPage('Other', { id: 'shared-other' })
          : right.getPages()[0]!.id;
    if (relationship !== 'same-page')
      await seedMemoryDocument(right, rightPage);
    const documents = [...new Set([left, right])];
    const before = documents.map(canonical);
    const owned = [
      createPageCanvasSession(
        left,
        left.getPage(leftPage)!,
        {
          viewId: 'main-canvas',
          paneId: 'main',
          resource: { kind: 'canvas', key: `${left.id}/${leftPage}` },
        },
        () => true,
      ),
      createPageCanvasSession(
        right,
        right.getPage(rightPage)!,
        {
          viewId: 'side-canvas',
          paneId: 'side',
          resource: { kind: 'canvas', key: `${right.id}/${rightPage}` },
        },
        () => true,
      ),
    ];
    const dimensions: Geometry[] = [
      { width: 800, height: 800, x: 0, y: 0, scale: 1, visible: true },
      { width: 400, height: 800, x: 0, y: 0, scale: 1, visible: true },
    ];
    for (const [index, view] of owned.entries()) {
      disposers.push(() => view.close());
      const { x, y, scale } = dimensions[index]!;
      view.session.state.setViewport({ x, y, scale });
      disposers.push(view.attach());
    }
    const calls: Array<
      Array<{
        command: string;
        args: unknown;
        invokedAtMs: number | null;
        acknowledgedAtMs: number | null;
        reply: unknown;
        requestOrdinal: number;
        ackOrdinal: number | null;
        settlement: 'pending' | 'fulfilled' | 'rejected';
        error: { name: string; message: string; stack: string | null } | null;
      }>
    > = [[], []];
    let nextRequestOrdinal = 0,
      nextResponseOrdinal = 0;
    const pending = new Set<Promise<unknown>>();
    const acknowledgements: Promise<unknown>[] = [];
    const hosts: NativeRenderCoreHost[] = [];
    const timings: NativeInvokeTimingEvent[][] = [[], []];
    const instrumented =
      measured && control !== 'production-reference-instrument-off';
    let hostCount = 0;
    const observed: {
      space: NonNullable<ReturnType<typeof useEditorSpace>> | null;
    } = { space: null };
    let ioRejectionInjected = false;
    const drain = async () => {
      frame();
      // A completed FIFO reply may dispatch the next real barrier. Follow the
      // bounded observed acknowledgement lineage, rather than assuming a fixed
      // number of commands in an upload phase. The ordinary timeout is unchanged.
      let seen = -1;
      let negativeResponse: { error: unknown } | null = null;
      while (seen !== acknowledgements.length) {
        seen = acknowledgements.length;
        const responses = await Promise.allSettled(acknowledgements);
        const rejected = responses.find((value) => value.status === 'rejected');
        if (rejected?.status === 'rejected' && !negativeResponse)
          negativeResponse = { error: rejected.reason };
        if (observed.space) await observed.space.resourceBudgets.whenIdle();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        frame();
      }
      expect(pending.size).toBe(0);
      if (negativeResponse) throw negativeResponse.error;
    };
    const readFinal = () =>
      calls.map((items) => ({
        rect: items
          .filter((item) => item.command === 'set_canvas_output_rect')
          .at(-1)?.args,
        size: items.filter((item) => item.command === 'resize_surface').at(-1)
          ?.args,
        visible: items
          .filter((item) => item.command === 'set_canvas_active')
          .at(-1)?.args,
        resources: capturedMemoryResources(items).map((item) => ({
          command: item.command,
          header: item.header,
          byteLength: item.bytes.length,
          sha256: memorySourceHash(item.bytes),
        })),
        camera: (() => {
          const bytes = capturedFrameRecords(items)
            .filter((item) => item.tag === FRAME_RECORD.SET_VIEWPORT)
            .at(-1)?.bytes;
          if (!bytes) return null;
          const view = new DataView(
            bytes.buffer,
            bytes.byteOffset,
            bytes.byteLength,
          );
          return Array.from({ length: 6 }, (_, index) =>
            view.getFloat32(index * 4, true),
          );
        })(),
        frames: capturedFrameRecords(items).length,
      }));
    const startupCounts = [0, 0];
    let startupAvailable = false;
    let startupTimings: NativeInvokeTimingEvent[][] = [[], []];
    const arrivals: Array<{
      dueMs: number | null;
      actualMs: number | null;
      phase: string;
    }> = [];
    let phase = 'public-host-setup';
    let failurePhase: string | null = null;
    let semanticFailure: { error: unknown } | null = null;
    let cleanupFailure: { error: unknown } | null = null;
    let captureFailure: { error: unknown } | null = null;
    const describeError = (error: unknown) =>
      error instanceof Error
        ? {
            name: error.name,
            message: error.message,
            stack: error.stack ?? null,
          }
        : { name: 'ThrownValue', message: String(error), stack: null };
    try {
      let baseFactory: typeof createTauriRenderCoreHost | null = null;
      if (control === 'base-host-8474')
        baseFactory = (
          await import(
            /* @vite-ignore */ resolve(
              root,
              '.superpowers/cry273/base-host.mjs',
            )
          )
        ).createTauriRenderCoreHost;
      const unavailable = () => {
        throw new Error('capability outside qualified public canvas path');
      };
      disposers.push(
        installClientHost({
          navigation: {
            currentPath: () => '/',
            currentQuery: () => '',
            push: unavailable,
            back: unavailable,
            forward: unavailable,
            subscribe: unavailable,
          },
          files: { save: unavailable, pickFiles: unavailable },
          configureViewport: unavailable,
          sessionCarrier: { kind: 'cookie' },
          detachedRenderer: { createSession: unavailable },
          renderer: {
            kind: 'native',
            createHost: (options) => {
              const index = hostCount++;
              let canvasActivation = 0;
              let revision = 0,
                cap = 512 * 1024 * 1024,
                generation = 0;
              const snapshot = () => ({
                hostInstance: `io-${index}:${generation}`,
                revision,
                referenceTargetBytes: 512 * 1024 * 1024,
                representableMinimumBytes: 1024 * 1024,
                configuredTargetBytes: cap,
                cacheLimitBytes: cap,
                tilePoolBytes: cap,
                cpuDecodedLimitBytes: Math.min(cap, 128 * 1024 * 1024),
                retainedTextLimitBytes: Math.min(cap, 256 * 1024 * 1024),
                contextBudgetedBytes: 0,
                contextPurgeableBytes: 0,
                externalEffectBytes: 0,
                cpuEncodedBytesEstimate: 0,
                cpuRgbaBytesEstimate: 0,
                deviceResidentBytes: null,
                pinnedBytes: null,
                inFlightBytes: null,
                reclaimedBytes: null,
                gpuCompleted: null,
              });
              const invoke: TauriHostOptions['invoke'] = (command, args) => {
                const captured = {
                  command,
                  args:
                    args instanceof Uint8Array
                      ? args.slice()
                      : structuredClone(args),
                  invokedAtMs: capture ? performance.now() : null,
                  acknowledgedAtMs: null as number | null,
                  reply: null as unknown,
                  requestOrdinal: ++nextRequestOrdinal,
                  ackOrdinal: null as number | null,
                  settlement: 'pending' as 'pending' | 'fulfilled' | 'rejected',
                  error: null as {
                    name: string;
                    message: string;
                    stack: string | null;
                  } | null,
                };
                calls[index]!.push(captured);
                const response = new Promise<unknown>(
                  (resolveReply, rejectReply) => {
                    setTimeout(() => {
                      try {
                        const payload = args as
                          | {
                              active?: boolean;
                              ownerGeneration?: number;
                              revision?: number;
                              targetBytes?: number;
                            }
                          | undefined;
                        if (command === 'claim_canvas_resource_budget')
                          generation = payload!.ownerGeneration!;
                        if (command === 'set_canvas_resource_budget') {
                          if (injectIORejection && !ioRejectionInjected) {
                            ioRejectionInjected = true;
                            throw new Error(
                              'CRY273 injected negative I/O response',
                            );
                          }
                          expect(payload!.ownerGeneration).toBe(generation);
                          revision = payload!.revision!;
                          cap = payload!.targetBytes!;
                        }
                        const reply =
                          command === 'set_canvas_active'
                            ? payload!.active
                              ? index === 0
                                ? String(++canvasActivation)
                                : `${index}:${++canvasActivation}`
                              : null
                            : command.includes('resource_budget') ||
                                command === 'discard_canvas_derived_resources'
                              ? snapshot()
                              : command.startsWith('read_') ||
                                  command.includes('snapshot')
                                ? new Uint8Array(0)
                                : 0;
                        captured.reply =
                          reply instanceof Uint8Array
                            ? reply.slice()
                            : structuredClone(reply);
                        captured.settlement = 'fulfilled';
                        // Stamp exactly once, after validation and reply copying;
                        // a copy failure is a negative I/O response, not a successful ACK.
                        if (capture)
                          captured.acknowledgedAtMs = performance.now();
                        captured.ackOrdinal = ++nextResponseOrdinal;
                        resolveReply(reply);
                      } catch (error) {
                        captured.settlement = 'rejected';
                        captured.error = describeError(error);
                        if (capture)
                          captured.acknowledgedAtMs = performance.now();
                        captured.ackOrdinal = ++nextResponseOrdinal;
                        rejectReply(error);
                      }
                    }, 4);
                  },
                );
                if (acknowledgements.length >= 4096)
                  throw new Error('bounded I/O capture capacity exceeded');
                acknowledgements.push(response);
                pending.add(response);
                void response.then(
                  () => pending.delete(response),
                  () => pending.delete(response),
                );
                return response;
              };
              const host = (baseFactory ?? createTauriRenderCoreHost)({
                ...(instrumented
                  ? {
                      traceRecorder: new CanvasTraceRecorder({
                        producerId: decodeTraceProducerId(1),
                        nowMonotonicMs: () => performance.now(),
                        encodeRecord: (entry) =>
                          new TextEncoder().encode(JSON.stringify(entry)),
                      }),
                      causalContexts: new CausalContextStore(),
                      onNativeInvokeTiming: (
                        event: NativeInvokeTimingEvent,
                      ) => {
                        if (timings[index]!.length >= 4096)
                          throw new Error('bounded timing capacity exceeded');
                        timings[index]!.push(event);
                      },
                    }
                  : {}),
                ...options,
                outputId: options.outputId,
                invoke,
                textMeasurement: createNativeTextMeasurementCore(async () => ({
                  // Ordinary WASM I/O boundary only: preparation resolves, layout outputs remain unavailable.
                  HEAPU8: new Uint8Array(8 * 1024 * 1024),
                  _malloc: () => 8,
                  _free: () => {},
                  _measure_register_font: () => {},
                  _measure_text_layout_metrics: () => 0,
                  _measure_text_layout_metrics_len: () => 0,
                  _measure_text_layout_snapshot: () => 0,
                  _measure_text_layout_snapshot_len: () => 0,
                })),
              });
              hosts.push(host);
              return host;
            },
            setCanvasCursor: (cursor) => {
              document.documentElement.style.cursor = cursor;
            },
          },
        }),
      );
      render(
        React.createElement(
          React.Fragment,
          null,
          <EditorSpaceProvider>
            <BudgetControl
              mode={control}
              publish={(value) => {
                observed.space = value;
              }}
            />
            {owned.map((view, index) => (
              <RuntimeCanvas
                key={index}
                owned={view}
                index={index}
                dimensions={dimensions}
              />
            ))}
          </EditorSpaceProvider>,
        ),
      );
      await vi.waitFor(async () => {
        await drain();
        expect(calls.map((items) => items.map((item) => item.command))).toEqual(
          [
            expect.arrayContaining(['register_asset', 'register_font']),
            expect.arrayContaining(['register_asset', 'register_font']),
          ],
        );
      });
      resize();
      await drain();
      expect(hostCount).toBe(2);
      const canvases = [...document.querySelectorAll('canvas')];
      expect(canvases).toHaveLength(2);
      for (const canvas of canvases) {
        canvas.setPointerCapture = () => {};
        canvas.releasePointerCapture = () => {};
        canvas.hasPointerCapture = () => false;
      }
      const user = userEvent.setup();
      await user.pointer([
        {
          target: canvases[0]!,
          coords: { clientX: 64, clientY: 64 },
          keys: '[MouseLeft>]',
        },
        {
          target: canvases[0]!,
          coords: { clientX: 64, clientY: 64 },
          keys: '[/MouseLeft]',
        },
      ]);
      await drain();
      expect(
        owned.map((view) => view.session.state.getSelection().targets.size),
      ).toEqual([1, 0]);
      expect(
        calls.every((items) =>
          capturedMemoryResources(items).some(
            (item) => item.command === 'register_asset',
          ),
        ),
      ).toBe(true);
      expect(
        calls.every((items) =>
          capturedMemoryResources(items).some(
            (item) => item.command === 'register_font',
          ),
        ),
      ).toBe(true);
      const resources = calls.map((items) => capturedMemoryResources(items));
      expect(
        resources.every((items) =>
          items.some(
            (item) =>
              item.command === 'register_asset' &&
              memorySourceHash(item.bytes) === first.pngSha,
          ),
        ),
      ).toBe(true);
      expect(
        resources.every((items) =>
          items.some(
            (item) =>
              item.command === 'register_font' &&
              memorySourceHash(item.bytes) === first.fontSha,
          ),
        ),
      ).toBe(true);
      startupCounts.splice(0, 2, ...calls.map((items) => items.length));
      startupAvailable = true;
      startupTimings = timings.map((items) => items.slice());
      for (const items of timings) items.length = 0;
      const script = [...canvasMemoryWorkload(2)];
      const lastStep = script.at(-1)!;
      for (let cycle = 0; cycle < 3; cycle++)
        for (const visible of [false, true])
          script.push({
            atMs: lastStep.atMs + 32 * (cycle * 2 + (visible ? 2 : 1)),
            phase: visible ? 'restore' : 'maximize',
            geometry: lastStep.geometry.map((value, index) => ({
              ...value,
              visible: index === 0 ? visible : true,
            })),
          });
      phase = 'fixed-replay';
      const start = measured ? performance.now() : null;
      for (let index = 0; index < script.length; index++) {
        const step = script[index]!;
        const due = start === null ? null : start + step.atMs;
        if (due !== null && due > performance.now())
          await new Promise<void>((resolve) =>
            setTimeout(resolve, due - performance.now()),
          );
        arrivals.push({
          dueMs: due,
          actualMs: measured ? performance.now() : null,
          phase: step.phase,
        });
        if (step.phase === 'upload')
          for (const [output, items] of resources.entries())
            for (const resource of items)
              if (resource.command === 'register_asset')
                hosts[output]!.registerAsset(
                  resource.header[0]!,
                  resource.bytes,
                );
        dimensions.splice(
          0,
          2,
          ...step.geometry.map((value) => ({ ...value })),
        );
        act(() => {
          if (!dimensions[0]!.visible)
            observed.space!.layoutOwner.maximize('side');
          else observed.space!.layoutOwner.restore();
          owned.forEach((view, output) =>
            view.session.state.setViewport({
              x: dimensions[output]!.x,
              y: dimensions[output]!.y,
              scale: dimensions[output]!.scale,
            }),
          );
        });
        resize();
        // Untimed qualification finishes semantic phases; no performance arrival clock.
        if (!measured && script[index + 1]?.phase !== step.phase) await drain();
      }
      await drain();
      expect(arrivals).toHaveLength(117);
      phase = 'semantic-oracles';
      if (injectSemanticFailure)
        throw new Error(
          'CRY273 injected semantic failure after completed public replay',
        );
      expect(documents.map(canonical)).toEqual(before);
      expect(
        owned.map((view) => view.session.state.getSelection().targets.size),
      ).toEqual([1, 0]);
      expect(
        left.getPage(leftPage)!.sceneGraph.getNode(first.rect.id),
      ).toBeTruthy();
      expect(networkAttempts).toBe(0);
      if (control === 'base-host-8474')
        expect(
          calls.flat().some((item) => item.command.includes('resource_budget')),
        ).toBe(false);
      else {
        expect(
          calls.every((items) =>
            items.some(
              (item) => item.command === 'claim_canvas_resource_budget',
            ),
          ),
        ).toBe(true);
        expect(observed.space!.resourceBudgets.read().owners).toHaveLength(2);
        expect(
          observed.space!.resourceBudgets.read().physicalReclaimedBytes,
        ).toBeNull();
        if (control === 'independent-current')
          expect(
            calls
              .flat()
              .some((item) => item.command === 'set_canvas_resource_budget'),
          ).toBe(false);
        else {
          expect(
            calls
              .flat()
              .some(
                (item) =>
                  item.command === 'set_canvas_resource_budget' &&
                  (item.args as { targetBytes: number }).targetBytes <
                    512 * 1024 * 1024,
              ),
          ).toBe(true);
          // A phase-drained hidden owner must trim. In the absolute replay a
          // return may precede the pending quota reply, correctly cancelling trim.
          if (!measured)
            expect(
              calls[0]!.some(
                (item) => item.command === 'discard_canvas_derived_resources',
              ),
            ).toBe(true);
          expect(
            observed
              .space!.resourceBudgets.read()
              .owners.every(
                (owner) => owner.appliedBytes <= owner.reservationBytes,
              ),
          ).toBe(true);
        }
      }
      const replayCalls = calls
        .flat()
        .sort((left, right) => left.requestOrdinal - right.requestOrdinal);
      expect(replayCalls.map((item) => item.requestOrdinal)).toEqual(
        Array.from({ length: replayCalls.length }, (_, index) => index + 1),
      );
      expect(
        replayCalls
          .map((item) => item.ackOrdinal)
          .sort((left, right) => left! - right!),
      ).toEqual(
        Array.from({ length: replayCalls.length }, (_, index) => index + 1),
      );
      // This fixed replay has no hidden canonical edits that legitimately send frame updates.
      for (const items of calls) {
        let active = true;
        for (const item of items) {
          if (item.command === 'set_canvas_active')
            active = (item.args as { active: boolean }).active;
          if (
            item.command === 'discard_canvas_derived_resources' ||
            item.command === 'frame_commit'
          )
            expect(active).toBe(item.command === 'frame_commit');
        }
      }
      const mainAdmission = calls[0]!
        .filter((item) => item.command === 'set_canvas_active')
        .map((item) => (item.args as { active: boolean }).active);
      // Four hide/return intervals occur during the 117 arrivals; teardown's
      // final false admission is captured separately as cleanup.
      expect(mainAdmission).toEqual([
        true,
        false,
        true,
        false,
        true,
        false,
        true,
        false,
        true,
      ]);
      const final = readFinal();
      expect(
        final.every((value) => (value.visible as { active: boolean }).active),
      ).toBe(true);
      expect(final.map((value) => value.size)).toEqual([
        { width: 800, height: 800 },
        { width: 400, height: 800 },
      ]);
      // Side rebases its local camera when the pane origin moves. Compare
      // the scene's screen position, which stays fixed across that rebase.
      expect(
        final.map((value) => {
          const { rect } = value.rect as { rect: { x: number; y: number } };
          const [x, y, scale, ...size] = value.camera!;
          return [rect.x + x! * scale!, rect.y + y! * scale!, scale, ...size];
        }),
      ).toEqual([
        [0, 0, 1, 800, 800, 1],
        [100, 0, 1, 400, 800, 1],
      ]);
      expect(final.map((value) => value.rect)).toEqual(
        [0, 800].map((x, index) => ({
          rect: {
            x,
            y: 0,
            width: index === 0 ? 800 : 400,
            height: 800,
            dpr: 1,
            viewportWidth: 1200,
            viewportHeight: 800,
            contentAnchor: 'right',
            clip: undefined,
          },
        })),
      );
    } catch (error) {
      semanticFailure = { error };
      failurePhase = phase;
    } finally {
      const beforeCleanupLedger =
        observed.space?.resourceBudgets.read() ?? null;
      const beforeCleanupTimings = timings.map((items) => items.slice());
      const beforeCleanupCounts = calls.map((items) => items.length);
      let final: ReturnType<typeof readFinal> | null = null;
      let observationFailure: {
        name: string;
        message: string;
        stack: string | null;
      } | null = null;
      try {
        final = readFinal();
      } catch (error) {
        observationFailure = describeError(error);
      }
      phase = 'cleanup';
      let cleanupLedger: ReturnType<
        NonNullable<typeof observed.space>['resourceBudgets']['read']
      > | null = null;
      let cleanupDrained = false;
      try {
        cleanup();
        await drain();
        cleanupDrained = pending.size === 0;
        cleanupLedger = observed.space?.resourceBudgets.read() ?? null;
        if (cleanupLedger) expect(cleanupLedger.owners).toHaveLength(0);
        expect(documents.map(canonical)).toEqual(before);
      } catch (error) {
        cleanupFailure = { error };
      }
      // Clone byte views in their original realm: structuredClone crosses the
      // jsdom/Node boundary and changes instanceof identity before binary storage.
      // Observe actual cleanup ownership even when the drain reports a negative reply.
      cleanupDrained = pending.size === 0;
      cleanupLedger = observed.space?.resourceBudgets.read() ?? null;
      const capturedCalls = calls.map((items) =>
        items.map((item) => ({
          ...item,
          args:
            item.args instanceof Uint8Array
              ? item.args.slice()
              : structuredClone(item.args),
          reply:
            item.reply instanceof Uint8Array
              ? item.reply.slice()
              : structuredClone(item.reply),
        })),
      );
      const capturedPending = pending.size;
      const capturedCleanupTimings = timings.map((items, index) =>
        items.slice(beforeCleanupTimings[index]!.length),
      );
      if (capture) {
        try {
          const output = resolve(
            root,
            '.superpowers/cry273',
            measured ? `transport-${batchId}` : `qualification-${batchId}`,
            relationship,
            `${control}${measured ? `-round-${round}` : ''}`,
          );
          await mkdir(resolve(output, 'wire'), { recursive: true });
          const stored = new Set<string>();
          const store = async (bytes: Uint8Array) => {
            const sha256 = memorySourceHash(bytes);
            const path = `wire/${sha256}.bin`;
            if (!stored.has(sha256)) {
              await writeFile(resolve(output, path), bytes, { flag: 'wx' });
              stored.add(sha256);
            }
            return {
              kind: 'binary',
              path,
              sha256,
              byteLength: bytes.byteLength,
            };
          };
          const wireSequence = [];
          for (const [owner, items] of capturedCalls.entries())
            for (const [invocation, item] of items.entries())
              wireSequence.push({
                owner,
                invocation,
                requestOrdinal: item.requestOrdinal,
                ackOrdinal: item.ackOrdinal,
                settlement: item.settlement,
                error: item.error,
                command: item.command,
                args:
                  item.args instanceof Uint8Array
                    ? await store(item.args)
                    : item.args,
                reply:
                  item.reply instanceof Uint8Array
                    ? await store(item.reply)
                    : item.reply,
                invokedAtMs: item.invokedAtMs,
                acknowledgedAtMs: item.acknowledgedAtMs,
                phase:
                  invocation >= beforeCleanupCounts[owner]!
                    ? 'cleanup'
                    : !startupAvailable
                      ? 'setup'
                      : invocation < startupCounts[owner]!
                        ? 'startup'
                        : 'steady',
              });
          wireSequence.sort(
            (left, right) => left.requestOrdinal - right.requestOrdinal,
          );
          await writeFile(
            resolve(output, 'result.json'),
            JSON.stringify(
              {
                relationship,
                control,
                round,
                hostCount,
                status: semanticFailure || cleanupFailure ? 'failed' : 'passed',
                failurePhase,
                failures: {
                  semantic: semanticFailure
                    ? describeError(semanticFailure.error)
                    : null,
                  cleanup: cleanupFailure
                    ? describeError(cleanupFailure.error)
                    : null,
                  observation: observationFailure,
                },
                available: {
                  startup: startupAvailable,
                  final: final !== null,
                  completeReplay: arrivals.length === 117,
                  completeFinal:
                    final !== null &&
                    final.every(
                      (value) =>
                        value.rect !== undefined &&
                        value.size !== undefined &&
                        value.visible !== undefined &&
                        value.camera !== null,
                    ),
                  ledger: beforeCleanupLedger !== null,
                  cleanupLedger: cleanupLedger !== null,
                },
                captureContract:
                  'public host setup onward; stylesheet/font/document/session setup before the capture boundary remains raw-only',
                responseOrdering:
                  'ackOrdinal/time order actual fulfilled or rejected I/O responses; a negative response is not a successful quota ACK or GPU completion',
                lineage: {
                  requestCount: wireSequence.length,
                  acknowledgedCount: wireSequence.filter(
                    (item) => item.ackOrdinal !== null,
                  ).length,
                  unsettledCount: wireSequence.filter(
                    (item) => item.settlement === 'pending',
                  ).length,
                  rejectedCount: wireSequence.filter(
                    (item) => item.settlement === 'rejected',
                  ).length,
                  pendingAtCapture: capturedPending,
                },
                startupCounts: startupAvailable ? startupCounts : null,
                startupTimings:
                  instrumented && startupAvailable ? startupTimings : null,
                arrivals,
                steadyTimings: instrumented ? beforeCleanupTimings : null,
                cleanupTimings: instrumented ? capturedCleanupTimings : null,
                wireSequence,
                steadyCounts: startupAvailable
                  ? capturedCalls.map(
                      (_, index) =>
                        beforeCleanupCounts[index]! - startupCounts[index]!,
                    )
                  : null,
                canonicalBefore: before,
                canonicalAfter: documents.map(canonical),
                expectedBitmapSha: first.pngSha,
                expectedFontSha: first.fontSha,
                networkAttempts,
                sourceDigest: process.env.CRY273_CAPTURE_SOURCE_DIGEST,
                methodSourceDigest: process.env.CRY273_METHOD_SOURCE_DIGEST,
                final,
                ledger: beforeCleanupLedger,
                cleanup: {
                  drained: cleanupDrained,
                  ownerCount: cleanupLedger?.owners.length ?? null,
                  ledger: cleanupLedger,
                  canonical: documents.map(canonical),
                },
                timing: null,
                nativeFootprint: null,
                presentation: null,
                gpuCompletion: null,
                reclaim: null,
              },
              null,
              2,
            ),
            { flag: 'wx' },
          );
        } catch (error) {
          captureFailure = { error };
          console.error('CRY273 capture failure', describeError(error));
        }
      }
    }
    if (semanticFailure) throw semanticFailure.error;
    if (cleanupFailure) throw cleanupFailure.error;
    if (captureFailure) throw captureFailure.error;
  },
);
