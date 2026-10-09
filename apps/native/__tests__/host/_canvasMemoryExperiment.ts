import {
  createTauriRenderCoreHost,
  type TauriInvoke,
} from '../../src/host/tauriRenderCoreHost';
import { FRAME_RECORD } from '../../src/host/render-core/nativeFrameCodec';
import {
  CanvasTraceRecorder,
  CausalContextStore,
  decodeTraceProducerId,
} from '@repo/renderer/render-core/trace';
import type { NativeInvokeTimingEvent } from '../../src/host/render-core/NativeInvokeQueue';
import { inertTextMeasurement } from './_inertTextMeasurement';

export type MemoryWorkloadPhase =
  | 'cold'
  | 'warm'
  | 'grow'
  | 'shrink'
  | 'reverse'
  | 'oscillation'
  | 'pan'
  | 'zoom'
  | 'settle'
  | 'upload'
  | 'maximize'
  | 'restore';

export interface MemoryGeometry {
  width: number;
  height: number;
  x: number;
  y: number;
  scale: number;
  visible: boolean;
}

export interface MemoryWorkloadStep {
  atMs: number;
  phase: MemoryWorkloadPhase;
  geometry: readonly MemoryGeometry[];
}

/** All inputs have absolute due times; no replay waits for an earlier ACK. */
export function canvasMemoryWorkload(
  outputs: 1 | 2,
): readonly MemoryWorkloadStep[] {
  const phases: readonly MemoryWorkloadPhase[] = [
    'cold',
    'warm',
    'grow',
    'shrink',
    'reverse',
    'oscillation',
    'pan',
    'zoom',
    'settle',
    'upload',
    'maximize',
    'restore',
  ];
  const steps: MemoryWorkloadStep[] = [];
  let atMs = 0;
  let previous: readonly MemoryGeometry[] = [];
  for (const phase of phases) {
    const count =
      phase === 'cold' || phase === 'warm' || phase === 'restore' ? 1 : 12;
    for (let i = 0; i < count; i++) {
      const share =
        phase === 'grow'
          ? 0.25 + i / 24
          : phase === 'shrink'
            ? 0.75 - i / 24
            : phase === 'reverse' || phase === 'oscillation'
              ? i % 2 === 0
                ? 0.25
                : 0.75
              : phase === 'pan' ||
                  phase === 'zoom' ||
                  phase === 'settle' ||
                  phase === 'upload'
                ? i % 2 === 0
                  ? 0.55
                  : 0.7
                : phase === 'maximize'
                  ? 0
                  : 2 / 3;
      const geometry = Array.from({ length: outputs }, (_, index) => ({
        // A hidden output keeps a positive surface/camera. Visibility is separate.
        width:
          outputs === 1
            ? 1200
            : phase === 'maximize' && index === 0
              ? (previous[0]?.width ?? 800)
              : Math.max(
                  1,
                  Math.round(1200 * (index === 0 ? share : 1 - share)),
                ),
        height: 800,
        x: index === 0 && phase === 'pan' ? i * 24 : index * 100,
        y: 0,
        scale:
          index === 0 && phase === 'zoom'
            ? 1 + i / 12
            : index === 0 && phase === 'settle'
              ? 23 / 12
              : 1,
        visible: !(outputs === 2 && phase === 'maximize' && index === 0),
      }));
      steps.push({ atMs, phase, geometry });
      previous = geometry;
      atMs +=
        phase === 'cold' || phase === 'warm' || phase === 'settle' ? 32 : 4;
    }
  }
  return steps;
}

export interface CapturedHostCall {
  command: string;
  args: unknown;
  invokedAtMs: number | null;
  acknowledgedAtMs: number | null;
}

/** Real product transport; only the far-side I/O service is controlled here.
 * The configured service time is synthetic workload input, never native timing.
 * Inert text measurement stays unready: this captures text payloads, not layout.
 */
export function recordingCanvasMemoryHost(
  outputId: string,
  serviceMs = 0,
  factory = createTauriRenderCoreHost,
  record = true,
) {
  const calls: CapturedHostCall[] = [];
  const timings: NativeInvokeTimingEvent[] = [];
  const finalCalls = new Map<string, CapturedHostCall>();
  const acknowledgements: Promise<unknown>[] = [];
  const invoke: TauriInvoke = (command, args) => {
    if (acknowledgements.length >= 4096)
      return Promise.reject(new Error('bounded capture capacity exceeded'));
    const call: CapturedHostCall = {
      command,
      args: record
        ? args instanceof Uint8Array
          ? args.slice()
          : structuredClone(args)
        : args,
      invokedAtMs: record ? performance.now() : null,
      acknowledgedAtMs: null,
    };
    if (record) calls.push(call);
    finalCalls.set(command, call);
    const reply = new Promise<unknown>((resolve) => {
      const finish = () => {
        if (record) call.acknowledgedAtMs = performance.now();
        resolve(
          command.startsWith('read_') || command.includes('snapshot')
            ? new Uint8Array(0)
            : 0,
        );
      };
      if (serviceMs > 0) setTimeout(finish, serviceMs);
      else queueMicrotask(finish);
    });
    acknowledgements.push(reply);
    return reply;
  };
  // Match createNativeHost's existing development diagnostics without starting
  // a recording or inventing causal identities. Queue endpoint only.
  const trace = record
    ? {
        traceRecorder: new CanvasTraceRecorder({
          producerId: decodeTraceProducerId(1),
          nowMonotonicMs: () => performance.now(),
          encodeRecord: (entry) =>
            new TextEncoder().encode(JSON.stringify(entry)),
        }),
        causalContexts: new CausalContextStore(),
        onNativeInvokeTiming: (event: NativeInvokeTimingEvent) => {
          if (timings.length >= 4096)
            throw new Error('bounded timing capture capacity exceeded');
          timings.push(event);
        },
      }
    : {};
  const host = factory({
    outputId,
    invoke,
    textMeasurement: inertTextMeasurement(),
    ...trace,
  });
  return {
    host,
    calls,
    finalCalls,
    timings,
    async idle() {
      // A reply can dispatch the next ordered call; keep the same live registry.
      let seen = 0;
      while (seen !== acknowledgements.length) {
        seen = acknowledgements.length;
        await Promise.all(acknowledgements);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    },
  };
}

/** Decode only the external frame wire, never an engine internal collaborator. */
export function capturedFrameRecords(calls: readonly CapturedHostCall[]) {
  const records: { tag: number; bytes: Uint8Array }[] = [];
  for (const call of calls) {
    if (call.command !== 'frame_commit' || !(call.args instanceof Uint8Array))
      continue;
    const bytes = call.args;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (
      bytes.length < 12 ||
      view.getUint32(0, true) !== 0x465a4c47 ||
      view.getUint16(4, true) !== 1
    )
      throw new Error('invalid captured frame envelope');
    let offset = 12;
    for (let i = 0; i < view.getUint16(6, true); i++) {
      if (offset + 8 > bytes.length) throw new Error('truncated record header');
      const length = view.getUint32(offset + 4, true);
      if (offset + 8 + length > bytes.length)
        throw new Error('truncated record payload');
      records.push({
        tag: view.getUint8(offset),
        bytes: bytes.slice(offset + 8, offset + 8 + length),
      });
      offset += 8 + length;
    }
    if (offset !== bytes.length) throw new Error('unexpected frame tail');
  }
  return records;
}

export function capturedSceneDeltas(calls: readonly CapturedHostCall[]) {
  return capturedFrameRecords(calls).filter(
    (record) => record.tag === FRAME_RECORD.APPLY_DELTAS,
  );
}

/** Decode the existing registration wire, including the IDs actually serialized. */
export function capturedMemoryResources(calls: readonly CapturedHostCall[]) {
  return calls.flatMap((call) => {
    if (
      call.command !== 'register_font' &&
      call.command !== 'register_asset' &&
      call.command !== 'register_asset_rgba'
    )
      return [];
    if (!(call.args instanceof Uint8Array))
      throw new Error('registration body missing');
    const headerWords =
      call.command === 'register_font'
        ? 5
        : call.command === 'register_asset_rgba'
          ? 3
          : 1;
    const headerBytes = headerWords * 4;
    if (call.args.length <= headerBytes)
      throw new Error('truncated registration body');
    const view = new DataView(
      call.args.buffer,
      call.args.byteOffset,
      call.args.byteLength,
    );
    const header = Array.from({ length: headerWords }, (_, index) =>
      view.getUint32(index * 4, true),
    );
    return [
      { command: call.command, header, bytes: call.args.slice(headerBytes) },
    ];
  });
}

export async function replayMemoryTransport(
  captures: readonly ReturnType<typeof recordingCanvasMemoryHost>[],
  steps: readonly MemoryWorkloadStep[],
  uploadSources: readonly (readonly ReturnType<
    typeof capturedMemoryResources
  >[number][])[] = captures.map(() => []),
  clocked = true,
) {
  const arrivals: {
    dueMs: number | null;
    actualMs: number | null;
    phase: MemoryWorkloadPhase;
  }[] = [];
  const start = performance.now();
  for (const step of steps) {
    const due = start + step.atMs;
    const wait = due - performance.now();
    if (clocked && wait > 0)
      await new Promise<void>((resolve) => setTimeout(resolve, wait));
    arrivals.push({
      dueMs: clocked ? due : null,
      actualMs: clocked ? performance.now() : null,
      phase: step.phase,
    });
    for (const [index, capture] of captures.entries()) {
      const geometry = step.geometry[index];
      if (!geometry) throw new Error('workload output membership mismatch');
      if (step.phase === 'upload')
        for (const resource of uploadSources[index] ?? []) {
          // Repeat the actual captured asset bytes at their real wire IDs. This is
          // an I/O registration barrier, not new memory demand or allocation proof.
          if (resource.command === 'register_asset')
            capture.host.registerAsset(resource.header[0]!, resource.bytes);
          else if (resource.command === 'register_asset_rgba') {
            if (!capture.host.registerAssetRgba)
              throw new Error('RGBA registration unsupported by control host');
            capture.host.registerAssetRgba(
              resource.header[0]!,
              resource.bytes,
              resource.header[1]!,
              resource.header[2]!,
            );
          }
        }
      capture.host.resizeSurface?.(geometry.width, geometry.height);
      capture.host.setCanvasRect?.({
        x:
          index === 0 || !step.geometry[0]!.visible
            ? 0
            : step.geometry[0]!.width,
        y: 0,
        width: geometry.width,
        height: geometry.height,
        dpr: 1,
        viewportWidth: 1200,
        viewportHeight: 800,
      });
      capture.host.setViewport(
        geometry.x,
        geometry.y,
        geometry.scale,
        geometry.width,
        geometry.height,
        1,
      );
      capture.host.render(performance.now(), 16);
      if (step.phase === 'maximize' || step.phase === 'restore')
        capture.host.setCanvasActive(geometry.visible);
    }
  }
  await Promise.all(captures.map((capture) => capture.idle()));
  return {
    arrivals,
    nativePresentation: null,
    gpuAllocation: null,
    resident: null,
    reclaim: null,
  };
}
