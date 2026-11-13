import type { OperationResult } from '@repo/workspace/operations';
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
  evenVideoSize,
  padRgbaToEven,
  type Mp4Encoder,
  type Mp4EncoderOptions,
} from './encodeMp4';

/** Longest side, in pixels, a video export may have (after even rounding). */
export const MAX_VIDEO_SIDE = 3840;
export const VIDEO_FPS_OPTIONS = [24, 30, 60] as const;
export type VideoFps = (typeof VIDEO_FPS_OPTIONS)[number];
export const MIN_VIDEO_DURATION_S = 0.5;
export const MAX_VIDEO_DURATION_S = 60;
export const MIN_VIDEO_SCALE = 0.25;
export const MAX_VIDEO_SCALE = 4;

export const VIDEO_TOO_LARGE_MESSAGE =
  'Video is limited to 3840 px per side — lower the scale.';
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
  graph: SceneGraphLike;
  channel: Pick<RasterExportChannel, 'exportNode'> | null;
  /** An encoder for the even output size, or `null` when the host cannot. */
  createEncoder: (options: Mp4EncoderOptions) => Promise<Mp4Encoder | null>;
}

/** Deps for the given canvas, or the active editor. */
export function videoExportDeps(canvas?: CanvasSession): VideoExportDeps {
  return {
    graph: resolveExportSource(canvas).graph,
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

function exceedsCap(width: number, height: number): boolean {
  const even = evenVideoSize(width, height);
  return Math.max(even.width, even.height) > MAX_VIDEO_SIDE;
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
    exceedsCap(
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
  let frameSize: { width: number; height: number } | null = null;
  let finished = false;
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
        if (exceedsCap(width, height)) {
          return fail('video-too-large', VIDEO_TOO_LARGE_MESSAGE);
        }
        frameSize = { width, height };
        encoder = await deps.createEncoder({
          ...evenVideoSize(width, height),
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
          padRgbaToEven(result.bytes, width, height),
          Math.round((i * 1e6) / fps),
        );
      } catch (error) {
        return fail(
          'video-encode-failed',
          error instanceof Error ? error.message : 'Video encoding failed',
        );
      }
      onProgress?.(i + 1, total);
    }
    if (signal?.aborted || !encoder) return CANCELLED();
    let bytes: Uint8Array;
    try {
      bytes = await encoder.finish();
    } catch (error) {
      return fail(
        'video-encode-failed',
        error instanceof Error ? error.message : 'Video encoding failed',
      );
    }
    finished = true;
    if (signal?.aborted) return CANCELLED();
    return { ok: true, data: { filename, bytes } };
  } finally {
    if (!finished) encoder?.close();
  }
}
