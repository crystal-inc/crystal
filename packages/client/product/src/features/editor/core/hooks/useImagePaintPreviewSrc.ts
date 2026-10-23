import { useEffect, useMemo, useState } from 'react';
import type { Paint } from '@repo/paint';
import { encodeImageDataUrl } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';

/**
 * A data URL showing an image paint's bytes, for a swatch or a picker. Bytes
 * the document already holds show at once; bytes that live outside it are
 * fetched and shown when they arrive.
 */
export function useImagePaintPreviewSrc(
  doc: Pick<WorkspaceDoc, 'getImage' | 'loadImage'>,
  paint: Paint,
): string | undefined {
  const key = paint.type === 'image' ? paint.imageHash : null;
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
