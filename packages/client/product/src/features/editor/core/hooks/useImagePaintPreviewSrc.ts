import { useEffect, useMemo, useState } from 'react';
import type { Paint } from '@repo/paint';
import { encodeImageDataUrl } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';

type ImageBytesSource = Pick<WorkspaceDoc, 'getImage' | 'loadImage'>;

/** {@link useImageKeyPreviewSrc} of an image paint; no other paint has one. */
export function useImagePaintPreviewSrc(
  doc: ImageBytesSource,
  paint: Paint,
): string | undefined {
  return useImageKeyPreviewSrc(
    doc,
    paint.type === 'image' ? paint.imageHash : null,
  );
}

/**
 * A data URL showing the image stored under `key`, for a swatch or a picker.
 * Bytes the document already holds show at once; bytes that live outside it
 * are fetched and shown when they arrive.
 */
export function useImageKeyPreviewSrc(
  doc: ImageBytesSource,
  key: string | null,
): string | undefined {
  const held = useMemo(() => {
    if (key === null) return undefined;
    const bytes = doc.getImage(key);
    return bytes ? encodeImageDataUrl(bytes) : undefined;
  }, [doc, key]);
  const [loaded, setLoaded] = useState<{ key: string; src: string } | null>(
    null,
  );
  useEffect(() => {
    if (key === null || held !== undefined) return;
    let current = true;
    void doc.loadImage(key).then((bytes) => {
      if (current && bytes) setLoaded({ key, src: encodeImageDataUrl(bytes) });
    });
    return () => {
      current = false;
    };
  }, [doc, key, held]);
  return held ?? (loaded?.key === key ? loaded.src : undefined);
}
