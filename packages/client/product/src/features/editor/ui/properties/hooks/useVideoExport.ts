import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { saveFile } from '@/platform/saveFile';
import { evenVideoSize } from '@/features/editor/core/operations/export/video/encodeMp4';
import {
  MAX_VIDEO_DURATION_S,
  MAX_VIDEO_SCALE,
  MIN_VIDEO_DURATION_S,
  MIN_VIDEO_SCALE,
  VIDEO_FPS_OPTIONS,
  VIDEO_TOO_LARGE_MESSAGE,
  VIDEO_UNSUPPORTED_MESSAGE,
  runVideoExport,
  videoExportDeps,
  videoSizeExceedsCap,
  type VideoFps,
} from '@/features/editor/core/operations/export/video/runVideoExport';

export const DEFAULT_VIDEO_DURATION_S = 5;
export const DEFAULT_VIDEO_FPS: VideoFps = 30;
export const DEFAULT_VIDEO_SCALE = 1;

export interface VideoProgress {
  done: number;
  total: number;
}

const DURATION_STEP_S = 0.5;

const clamp = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v));

/**
 * Transient state of the Export section's video control: duration, frame
 * rate, scale, progress and cancellation. Nothing here is stored on the node
 * (unlike `exportSettings`); the export itself is `runVideoExport`, and the
 * bytes are saved as `video/mp4`.
 *
 * Whether this host can encode the current size is reported by a probe
 * (`reportSupport`) keyed by `probeKey`; until it answers the control is
 * disabled.
 */
export function useVideoExport(targets: readonly ResolvedSceneTarget[]) {
  const canvas = useOptionalCanvasSession();
  const primary = targets[0];
  const nodeId = primary?.target.kind === 'node' ? primary.target.nodeId : null;
  const transform = primary?.node.components.transform;

  const [durationS, setDurationS] = useState<number>(DEFAULT_VIDEO_DURATION_S);
  const [fps, setFps] = useState<VideoFps>(DEFAULT_VIDEO_FPS);
  const [scale, setScale] = useState<number>(DEFAULT_VIDEO_SCALE);
  const [progress, setProgress] = useState<VideoProgress | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [support, setSupport] = useState<{ key: string; ok: boolean } | null>(
    null,
  );
  const abort = useRef<AbortController | null>(null);

  const size = transform
    ? evenVideoSize(
        Math.ceil(transform.width * scale),
        Math.ceil(transform.height * scale),
      )
    : null;
  const tooLarge = size ? videoSizeExceedsCap(size.width, size.height) : false;
  const probeKey =
    size && !tooLarge ? `${size.width}x${size.height}@${fps}` : null;
  const supported =
    probeKey !== null && support?.key === probeKey ? support.ok : null;

  const blocked = tooLarge
    ? VIDEO_TOO_LARGE_MESSAGE
    : supported === false
      ? VIDEO_UNSUPPORTED_MESSAGE
      : null;
  const running = progress !== null;

  // Leaving the panel ends the export: abort it (no save, no state writes).
  useMountEffect(() => () => abort.current?.abort());

  const start = async () => {
    if (!nodeId || running || blocked || supported !== true) return;
    const controller = new AbortController();
    abort.current = controller;
    setFailure(null);
    setProgress({ done: 0, total: Math.round(durationS * fps) });
    try {
      const result = await runVideoExport(
        {
          nodeId,
          durationS,
          fps,
          scale,
          signal: controller.signal,
          onProgress: (done, total) => setProgress({ done, total }),
        },
        videoExportDeps(canvas ?? undefined),
      );
      if (controller.signal.aborted) return;
      if (!result.ok || !result.data) {
        if (result.error?.code !== 'export-cancelled')
          setFailure(result.error?.message ?? 'Video export failed');
        return;
      }
      await saveFile(result.data.bytes, result.data.filename, 'video/mp4');
    } catch (error) {
      if (!controller.signal.aborted)
        setFailure(
          error instanceof Error ? error.message : 'Video export failed',
        );
    } finally {
      if (abort.current === controller) abort.current = null;
      setProgress(null);
    }
  };

  return {
    available: nodeId !== null,
    durationS,
    fps,
    scale,
    setDurationS: (v: number) => {
      if (!Number.isFinite(v)) return;
      const snapped = Math.round(v / DURATION_STEP_S) * DURATION_STEP_S;
      setDurationS(clamp(snapped, MIN_VIDEO_DURATION_S, MAX_VIDEO_DURATION_S));
    },
    setFps: (v: number) => {
      if ((VIDEO_FPS_OPTIONS as readonly number[]).includes(v))
        setFps(v as VideoFps);
    },
    setScale: (v: number) => {
      if (Number.isFinite(v))
        setScale(clamp(v, MIN_VIDEO_SCALE, MAX_VIDEO_SCALE));
    },
    size,
    probeKey,
    reportSupport: (key: string, ok: boolean) => setSupport({ key, ok }),
    blocked,
    canStart: supported === true && blocked === null,
    running,
    progress,
    failure,
    start,
    cancel: () => abort.current?.abort(),
  };
}
