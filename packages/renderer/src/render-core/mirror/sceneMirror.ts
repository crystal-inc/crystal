/**
 * The scene mirror a render-core host was given, recorded so another render-core
 * can be brought to the same picture without the document behind it.
 *
 * A host receives a scene as one BULK delta followed by incremental deltas, plus
 * the fonts and image assets those deltas name. Replaying the same calls, in the
 * same order, into a fresh render-core reproduces the same mirror: the delta
 * protocol is the whole of what render-core knows about the scene. Opening a
 * document can then show its last picture from these bytes (17.7 MB for a
 * 100k-node page, applied in a fraction of a second) while the document
 * itself (142 MB of CRDT state for the same page) is still being loaded.
 *
 * Recording is a pass-through: every call reaches the wrapped host unchanged.
 */
export { afterCanvasPaintOpportunity } from '../afterCanvasPaintOpportunity';
import { inheritInputLatencyHost } from '../latency/activeInputLatencyProbe';
import type { RenderCoreHost } from '../RenderCoreHost';
import {
  HEADER_FLAGS,
  HEADER_OFFSETS,
  HEADER_SIZE,
} from '../generated/deltaLayoutV2';
import { renderCoreCamera } from '../engine/RenderCoreViewportPublisher';

/**
 * The host camera for an editor camera (`ViewportState`): what the canvas
 * showing that camera hands its host, and what a replayed mirror is shown
 * through.
 */
export function sceneMirrorViewport(camera: {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}): { readonly x: number; readonly y: number; readonly scale: number } {
  return renderCoreCamera(camera.x, camera.y, camera.scale);
}

export interface SceneMirrorFont {
  readonly familyId: number;
  readonly faceId: number;
  readonly bytes: Uint8Array;
  readonly weight: number;
  readonly italic: boolean;
  readonly isFallback: boolean;
  readonly isEmoji: boolean;
}

export type SceneMirrorAsset =
  | {
      readonly id: number;
      readonly kind: 'encoded';
      readonly bytes: Uint8Array;
    }
  | {
      readonly id: number;
      readonly kind: 'rgba';
      readonly bytes: Uint8Array;
      readonly width: number;
      readonly height: number;
    };

/** One complete, replayable picture of a scene. */
export interface SceneMirrorRecording {
  /** The delta wire version of `bulk`; a replay into another version is refused. */
  readonly wireVersion: number;
  readonly bulk: Uint8Array;
  /** Incremental deltas applied after `bulk`, in order. */
  readonly deltas: readonly Uint8Array[];
  readonly fonts: readonly SceneMirrorFont[];
  readonly assets: readonly SceneMirrorAsset[];
  /** `setBackground` arguments, when the host was given a background. */
  readonly background: readonly [number, number, number] | null;
  /** Bytes held by the recording. */
  readonly byteLength: number;
}

export interface SceneMirrorRecorder<
  Host extends RenderCoreHost = RenderCoreHost,
> {
  /** The host to hand the engine: the wrapped one, recording as it goes. */
  readonly host: Host;
  /**
   * The mirror as the host now holds it, or `null` when there is no complete
   * one: before the first bulk, after a rejected delta, or past `maxBytes`.
   */
  snapshot(): SceneMirrorRecording | null;
  /** The canvas as the host was last told to paint it, also with no complete mirror. */
  background(): SceneMirrorRecording['background'];
  /** Called after every recorded change; returns an unsubscribe. */
  subscribe(listener: () => void): () => void;
}

/** Reads a delta header: whether it is a bulk and which wire version it carries. */
function deltaHeader(
  bytes: ArrayBuffer,
): { bulk: boolean; wireVersion: number } | null {
  if (bytes.byteLength < HEADER_SIZE) return null;
  const view = new DataView(bytes);
  return {
    bulk:
      (view.getUint16(HEADER_OFFSETS.flags, true) & HEADER_FLAGS.BULK) !== 0,
    wireVersion: view.getUint16(HEADER_OFFSETS.version, true),
  };
}

export function recordSceneMirror<Host extends RenderCoreHost>(
  host: Host,
  options: { readonly maxBytes: number },
): SceneMirrorRecorder<Host> {
  let bulk: Uint8Array | null = null;
  let wireVersion = 0;
  let deltas: Uint8Array[] = [];
  let deltaBytes = 0;
  const fonts = new Map<string, SceneMirrorFont>();
  const assets = new Map<number, SceneMirrorAsset>();
  let background: readonly [number, number, number] | null = null;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of [...listeners]) listener();
  };
  const byteLength = () => {
    let total = (bulk?.byteLength ?? 0) + deltaBytes;
    for (const font of fonts.values()) total += font.bytes.byteLength;
    for (const asset of assets.values()) total += asset.bytes.byteLength;
    return total;
  };

  // Each bulk starts a new mirror; a failure only invalidates the mirror it hit.
  let epoch = 0;
  const discardScene = () => {
    bulk = null;
    deltas = [];
    deltaBytes = 0;
  };
  const record = (
    header: NonNullable<ReturnType<typeof deltaHeader>>,
    bytes: Uint8Array | null,
    status: number | Promise<number>,
  ) => {
    if (header.bulk) epoch += 1;
    if (!bytes) {
      if (bulk) discardScene();
    } else if (header.bulk) {
      bulk = bytes;
      wireVersion = header.wireVersion;
      deltas = [];
      deltaBytes = 0;
    } else {
      deltas.push(bytes);
      deltaBytes += bytes.byteLength;
    }
    const recordedIn = epoch;
    const settle = (code: number) => {
      if (code !== 0 && recordedIn === epoch) discardScene();
      changed();
    };
    if (typeof status === 'number') settle(status);
    else status.then(settle, () => settle(-1));
  };

  const overrides: Partial<RenderCoreHost> = {
    applyDeltas(buffer) {
      const header = deltaHeader(buffer);
      if (!header) return host.applyDeltas(buffer);
      // The delta chain can only grow until the next bulk. Resource bytes
      // can shrink on replacement, so they count only at snapshot time.
      const fits = header.bulk
        ? buffer.byteLength <= options.maxBytes
        : bulk !== null &&
          bulk.byteLength + deltaBytes + buffer.byteLength <= options.maxBytes;
      // An IPC host may transfer the buffer it is handed.
      const copy = fits ? new Uint8Array(buffer.slice(0)) : null;
      const status = host.applyDeltas(buffer);
      record(header, copy, status);
      return status;
    },
    registerFont(familyId, faceId, bytes, opts) {
      host.registerFont(familyId, faceId, bytes, opts);
      fonts.set(`${familyId}:${faceId}`, {
        familyId,
        faceId,
        bytes: bytes.slice(),
        weight: opts.weight,
        italic: opts.italic,
        isFallback: opts.isFallback ?? false,
        isEmoji: opts.isEmoji ?? false,
      });
      changed();
    },
    registerAsset(id, bytes) {
      host.registerAsset(id, bytes);
      assets.set(id, { id, kind: 'encoded', bytes: bytes.slice() });
      changed();
    },
    setBackground(bgColor, dotColor, pattern) {
      host.setBackground(bgColor, dotColor, pattern);
      const next = [bgColor, dotColor, pattern] as const;
      if (next.every((value, index) => value === background?.[index])) return;
      background = next;
      changed();
    },
  };
  if (host.registerAssetRgba) {
    const registerRgba = host.registerAssetRgba.bind(host);
    overrides.registerAssetRgba = (id, rgba, width, height) => {
      registerRgba(id, rgba, width, height);
      assets.set(id, { id, kind: 'rgba', bytes: rgba.slice(), width, height });
      changed();
    };
  }

  const wrapped = new Proxy(host, {
    get(target, property) {
      if (Object.prototype.hasOwnProperty.call(overrides, property)) {
        return overrides[property as keyof RenderCoreHost];
      }
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });

  inheritInputLatencyHost(wrapped, host);

  return {
    host: wrapped,
    snapshot() {
      if (bulk === null) return null;
      const total = byteLength();
      if (total > options.maxBytes) return null;
      return {
        wireVersion,
        bulk,
        deltas: [...deltas],
        fonts: [...fonts.values()],
        assets: [...assets.values()],
        background,
        byteLength: total,
      };
    },
    background: () => background,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The part of a render-core host a recording is replayed into. */
export type SceneMirrorReplayTarget = Pick<
  RenderCoreHost,
  'applyDeltas' | 'registerFont' | 'registerAsset' | 'setBackground'
> &
  Partial<Pick<RenderCoreHost, 'registerAssetRgba'>>;

/**
 * Bring `target` to the recorded picture: fonts and assets first, since deltas
 * name them, then the bulk and every incremental delta in order. Resolves `0`
 * on success, or the first failing status; a target left mid-replay holds no
 * picture worth showing.
 */
export async function replaySceneMirror(
  target: SceneMirrorReplayTarget,
  recording: SceneMirrorRecording,
): Promise<number> {
  for (const font of recording.fonts) {
    target.registerFont(font.familyId, font.faceId, font.bytes, {
      weight: font.weight,
      italic: font.italic,
      isFallback: font.isFallback,
      isEmoji: font.isEmoji,
    });
  }
  for (const asset of recording.assets) {
    if (asset.kind === 'encoded') target.registerAsset(asset.id, asset.bytes);
    else if (target.registerAssetRgba)
      target.registerAssetRgba(
        asset.id,
        asset.bytes,
        asset.width,
        asset.height,
      );
  }
  if (recording.background) target.setBackground(...recording.background);
  for (const delta of [recording.bulk, ...recording.deltas]) {
    const buffer = delta.buffer.slice(
      delta.byteOffset,
      delta.byteOffset + delta.byteLength,
    );
    const status = await target.applyDeltas(buffer as ArrayBuffer);
    if (status !== 0) return status;
  }
  return 0;
}
