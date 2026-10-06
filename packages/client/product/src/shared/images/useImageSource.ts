import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';

/** The caller keys the mounted image by source identity; each mount owns one URL. */
export function useImageSource(source: Blob): string | undefined {
  const [url, setUrl] = useState<string>();
  useMountEffect(() => {
    const objectUrl = URL.createObjectURL(source);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  });
  return url;
}
