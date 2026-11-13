import { useMountEffect } from '@repo/shared/react';
import { canEncodeMp4 } from '@/features/editor/core/operations/export/video/encodeMp4';

/**
 * Asks, once per mount, whether this host can encode an MP4 of the given size
 * and frame rate, and reports the answer. Render it with a `key` that names
 * the question so a changed size or frame rate asks again.
 */
export function VideoEncodeProbe({
  probeKey,
  width,
  height,
  fps,
  onResult,
}: {
  probeKey: string;
  width: number;
  height: number;
  fps: number;
  onResult: (key: string, ok: boolean) => void;
}) {
  useMountEffect(() => {
    let live = true;
    void canEncodeMp4(width, height, fps).then(
      (ok) => live && onResult(probeKey, ok),
      () => live && onResult(probeKey, false),
    );
    return () => {
      live = false;
    };
  });
  return null;
}
