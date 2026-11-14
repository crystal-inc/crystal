import type { OperationResult } from '@repo/workspace/operations';
import { pagePreviewBackground } from '@repo/workspace';
import { hexToRgba } from '@repo/paint';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  resolveExportChannelTarget,
  type ExportResourceLimits,
} from '@repo/engine/export';
import type { RasterExportChannel } from '@/features/editor/core/engine/editorExportCapability';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { DEFAULT_EXPORT_LIMITS } from '@/features/editor/core/operations/exportPolicy';
import { exportFilename } from '@/features/editor/core/operations/exportFilename';
import {
  resolveExportChannel,
  resolveExportSource,
} from '@/features/editor/core/operations/exportSource';
import {
  createMp4Encoder,
  createOpaqueFrameWriter,
  evenVideoSize,
  type OpaqueColor,
  type OpaqueFrameWriter,
  type Mp4Encoder,
  type Mp4EncoderOptions,
} from './encodeMp4';

/** Longest side, in pixels, a video export may have (after even rounding). */
export const MAX_VIDEO_SIDE = 3840;
/** Most pixels a video frame may have: 4K UHD, within H.264 level 5.1/5.2
 *  (3840×3840 is past what those levels admit). */
export const MAX_VIDEO_PIXELS = 3840 * 2160;
export const VIDEO_FPS_OPTIONS = [24, 30, 60] as const;
export type VideoFps = (typeof VIDEO_FPS_OPTIONS)[number];
export const MIN_VIDEO_DURATION_S = 0.5;
export const MAX_VIDEO_DURATION_S = 60;
export const MIN_VIDEO_SCALE = 0.25;
export const MAX_VIDEO_SCALE = 4;

export const VIDEO_TOO_LARGE_MESSAGE =
  'Video is limited to 4K (3840×2160) — lower the scale.';
export const VIDEO_UNSUPPORTED_MESSAGE = "Video export isn't supported here.";

/**
 * Per-frame limits: the editor's export defaults, with the byte ceiling raised
 * (never lowered) to admit one raw RGBA frame at the 3840-px cap. A raw frame is
 * charged against `maxBytes` like an encoded PNG, and a default tuned for
 * encoded files must not refuse a frame the video rules allow.
 */
export const VIDEO_FRAME_LIMITS: ExportResourceLimits = {
  ...DEFAULT_EXPORT_LIMITS,
  maxBytes: Math.max(
    DEFAULT_EXPORT_LIMITS.maxBytes ?? 0,
    MAX_VIDEO_SIDE * MAX_VIDEO_SIDE * 4,
  ),
};

export interface VideoExportInput {
  nodeId: string;
  /** Seconds, 0.5–60. */
  durationS: number;
  fps: number;
  /** Device scale, 0.25–4. */
  scale: number;
  signal?: AbortSignal;
  /** Frames encoded so far, out of `total`. */
  onProgress?: (done: number, total: number) => void;
}

export interface VideoExportPayload {
  filename: string;
  bytes: Uint8Array;
}

export interface VideoExportDeps {
  /**
   * The colour behind the node, `#rrggbb`: its page's preview background
   * (`pagePreviewBackground`), i.e. what the canvas shows behind the frame. An
   * MP4 has no alpha, so every frame is composited over it.
   */
  background: string;
  graph: SceneGraphLike;
  channel: Pick<RasterExportChannel, 'exportNode'> | null;
  /** An encoder for the even output size, or `null` when the host cannot. */
  createEncoder: (options: Mp4EncoderOptions) => Promise<Mp4Encoder | null>;
}

/** Deps for the given canvas, or the active editor. */
export function videoExportDeps(canvas?: CanvasSession): VideoExportDeps {
  const { doc, canonicalGraph, graph } = resolveExportSource(canvas);
  // The graph is one page's: the node's page is the page owning that graph.
  const page = doc ? findScenePage(doc, canonicalGraph) : undefined;
  return {
    background: pagePreviewBackground(page),
    graph,
    channel: resolveExportChannel(canvas),
    createEncoder: createMp4Encoder,
  };
}

type Failure = { ok: false; error: { code: string; message: string } };

function fail(code: string, message: string): Failure {
  return { ok: false, error: { code, message } };
}

const CANCELLED = (): Failure =>
  fail('export-cancelled', 'Video export cancelled');

function validateInput(input: VideoExportInput): Failure | null {
  const { durationS, fps, scale } = input;
  if (
    !Number.isFinite(durationS) ||
    durationS < MIN_VIDEO_DURATION_S ||
    durationS > MAX_VIDEO_DURATION_S
  ) {
    return fail(
      'invalid-input',
      `Duration must be ${MIN_VIDEO_DURATION_S}–${MAX_VIDEO_DURATION_S} s`,
    );
  }
  if (!(VIDEO_FPS_OPTIONS as readonly number[]).includes(fps)) {
    return fail(
      'invalid-input',
      `Frame rate must be one of ${VIDEO_FPS_OPTIONS.join(', ')}`,
    );
  }
  if (
    !Number.isFinite(scale) ||
    scale < MIN_VIDEO_SCALE ||
    scale > MAX_VIDEO_SCALE
  ) {
    return fail(
      'invalid-input',
      `Scale must be ${MIN_VIDEO_SCALE}–${MAX_VIDEO_SCALE}×`,
    );
  }
  return null;
}

/** Whether the even-rounded frame is past the 4K caps. */
export function videoSizeExceedsCap(width: number, height: number): boolean {
  const even = evenVideoSize(width, height);
  return (
    Math.max(even.width, even.height) > MAX_VIDEO_SIDE ||
    even.width * even.height > MAX_VIDEO_PIXELS
  );
}

/** `#rrggbb` (or `#rrggbbaa`, alpha ignored) as 0–255 channels. */
function opaqueColor(hex: string): OpaqueColor {
  const { r, g, b } = hexToRgba(hex);
  return {
    r: Math.round(r * 255),
    g: Math.round(g * 255),
    b: Math.round(b * 255),
  };
}

/**
 * EXPORT one node as an MP4: frame `i` is the node exported as raw RGBA at
 * program time `i / fps`, for `i < round(duration · fps)`, encoded at a
 * constant frame rate with timestamps `i · 1e6 / fps` µs. A READ, not a scene
 * mutation; saving the bytes is the caller's.
 *
 * Frames are requested one at a time and each waits for the encoder to take
 * it, so memory does not grow with the frame count. Cancelling (the signal)
 * stops requesting frames, closes the encoder and returns no bytes; a frame or
 * encoder failure returns that one error, likewise with the encoder closed.
 * Errors are returned, not notified — the caller decides how to show them.
 */
export async function runVideoExport(
  input: VideoExportInput,
  deps: VideoExportDeps,
): Promise<OperationResult<VideoExportPayload>> {
  const invalid = validateInput(input);
  if (invalid) return invalid;
  const { nodeId, fps, scale, signal, onProgress } = input;

  const node = deps.graph.getNode(nodeId);
  const target = node
    ? resolveExportChannelTarget(deps.graph, nodeId, true, true)
    : null;
  if (!node || !target?.bounds) {
    return fail('no-node', `Node ${nodeId} not found`);
  }
  if (!deps.channel) {
    return fail(
      'renderer-unavailable',
      'Video export needs the render-core renderer',
    );
  }
  // Refuse before rendering anything when the node's own size is already over.
  if (
    videoSizeExceedsCap(
      Math.ceil(target.bounds.width * scale),
      Math.ceil(target.bounds.height * scale),
    )
  ) {
    return fail('video-too-large', VIDEO_TOO_LARGE_MESSAGE);
  }
  if (signal?.aborted) return CANCELLED();

  const total = Math.round(input.durationS * fps);
  const filename = exportFilename(node.name, {
    format: 'mp4',
    scale,
    suffix: '',
  });

  let encoder: Mp4Encoder | null = null;
  let frames: OpaqueFrameWriter | null = null;
  let frameSize: { width: number; height: number } | null = null;
  let finished = false;
  let encoderClosed = false;
  const closeEncoder = (): void => {
    if (!encoder || encoderClosed) return;
    encoderClosed = true;
    encoder.close();
  };
  // Closing releases the encoder's queue/flush waits, so cancellation owns
  // pending work as well as the boundaries between rendered frames.
  signal?.addEventListener('abort', closeEncoder, { once: true });
  try {
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) return CANCELLED();
      const result = await deps.channel.exportNode(nodeId, {
        format: 'rgba',
        time: i / fps,
        scale,
        contentsOnly: target.contentsOnly,
        bounds: target.bounds,
        limits: VIDEO_FRAME_LIMITS,
        signal,
      });
      if (signal?.aborted) return CANCELLED();
      if (!result.ok) {
        if (result.error.kind === 'cancelled') return CANCELLED();
        return fail(
          'video-frame-failed',
          result.error.kind === 'resource-limit'
            ? `Video frame ${i + 1} exceeded its ${result.error.limit} limit`
            : `Video frame ${i + 1} could not be exported`,
        );
      }
      if (result.report.outcomes.some((outcome) => outcome.kind !== 'vector')) {
        return fail(
          'video-frame-failed',
          `Video frame ${i + 1} could not be exported without losing content`,
        );
      }
      const geometry = result.geometry;
      if (
        !geometry ||
        result.bytes.length !== geometry.deviceWidth * geometry.deviceHeight * 4
      ) {
        return fail(
          'video-frame-failed',
          `Video frame ${i + 1} has no pixel size`,
        );
      }
      const width = geometry.deviceWidth;
      const height = geometry.deviceHeight;
      if (!frameSize) {
        if (videoSizeExceedsCap(width, height)) {
          return fail('video-too-large', VIDEO_TOO_LARGE_MESSAGE);
        }
        frameSize = { width, height };
        frames = createOpaqueFrameWriter(
          width,
          height,
          opaqueColor(deps.background),
        );
        encoder = await deps.createEncoder({
          width: frames.width,
          height: frames.height,
          fps,
        });
        if (!encoder)
          return fail('video-unsupported', VIDEO_UNSUPPORTED_MESSAGE);
        if (signal?.aborted) return CANCELLED();
      } else if (width !== frameSize.width || height !== frameSize.height) {
        return fail(
          'video-frame-failed',
          `Video frame ${i + 1} changed size to ${width}×${height}`,
        );
      }
      try {
        await encoder!.addFrame(
          frames!.write(result.bytes),
          Math.round((i * 1e6) / fps),
        );
      } catch (error) {
        if (signal?.aborted) return CANCELLED();
        return fail(
          'video-encode-failed',
          error instanceof Error ? error.message : 'Video encoding failed',
        );
      }
      onProgress?.(i + 1, total);
    }
    if (signal?.aborted) return CANCELLED();
    if (!encoder) {
      // total ≥ 12 frames, and frame 0 always creates the encoder.
      return fail('video-encode-failed', 'Video export encoded no frames');
    }
    let bytes: Uint8Array;
    try {
      bytes = await encoder.finish();
    } catch (error) {
      if (signal?.aborted) return CANCELLED();
      return fail(
        'video-encode-failed',
        error instanceof Error ? error.message : 'Video encoding failed',
      );
    }
    finished = true;
    if (signal?.aborted) return CANCELLED();
    return { ok: true, data: { filename, bytes } };
  } finally {
    signal?.removeEventListener('abort', closeEncoder);
    if (!finished) closeEncoder();
  }
}
