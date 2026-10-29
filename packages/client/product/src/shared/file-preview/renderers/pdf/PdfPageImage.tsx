import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { PdfErrorCode } from '@embedpdf/models';
import {
  useRenderCapability,
  type RenderScope,
} from '@embedpdf/plugin-render/react';

function PageImage({
  renderer,
  pageIndex,
  scale,
  onError,
}: {
  renderer: RenderScope;
  pageIndex: number;
  scale: number;
  onError(error: unknown): void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  useMountEffect(() => {
    let disposed = false;
    let url: string | null = null;
    const task = renderer.renderPage({
      pageIndex,
      options: { scaleFactor: scale, dpr: 1 },
    });
    task.wait(
      (blob) => {
        if (disposed) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      },
      (error) => {
        if (!disposed) onError(error);
      },
    );
    return () => {
      disposed = true;
      task.abort({ code: PdfErrorCode.Cancelled, message: 'Preview closed' });
      if (url) URL.revokeObjectURL(url);
    };
  });
  return src ? (
    <img
      src={src}
      alt=''
      aria-hidden='true'
      draggable={false}
      onError={onError}
      className='pointer-events-none absolute inset-0 size-full'
    />
  ) : null;
}

/** Keep the low-resolution base visible while zoomed viewport tiles are replaced. */
export function PdfPageImage({
  documentId,
  pageIndex,
  scale,
  onError,
}: {
  documentId: string;
  pageIndex: number;
  scale: number;
  onError(error: unknown): void;
}) {
  const { provides } = useRenderCapability();
  return provides ? (
    <PageImage
      key={`${documentId}:${pageIndex}:${scale}`}
      renderer={provides.forDocument(documentId)}
      pageIndex={pageIndex}
      scale={scale}
      onError={onError}
    />
  ) : null;
}
