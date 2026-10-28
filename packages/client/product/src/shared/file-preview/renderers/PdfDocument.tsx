import { useCallback, useMemo, useState } from 'react';
import { Document, Page, pdfjs } from 'react-pdf';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { ChevronLeft, ChevronRight } from '@repo/ui-kit/icons';
import {
  DocumentSurface,
  FailedPreview,
  type DocumentRendererProps,
} from '../DocumentSurface';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export default function PdfDocument(props: DocumentRendererProps) {
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [scale, setScale] = useState(1);
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState(false);
  const options = useMemo(() => {
    const base = new URL('/preview-assets/pdfjs/', window.location.href).href;
    return {
      cMapUrl: `${base}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${base}standard_fonts/`,
      wasmUrl: `${base}wasm/`,
      isEvalSupported: false,
    };
  }, []);
  const measure = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const update = () => setWidth(Math.max(100, element.clientWidth - 32));
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => observer.disconnect();
  }, []);
  if (failed) return <FailedPreview {...props} />;
  return (
    <DocumentSurface
      onClose={props.onClose}
      zoom={{
        fitted: scale === 1,
        fit: () => setScale(1),
        zoomIn: () => setScale((value) => Math.min(4, value * 1.25)),
        zoomOut: () => setScale((value) => Math.max(0.25, value / 1.25)),
      }}
      navigation={
        <>
          <IconButton
            icon={ChevronLeft}
            ariaLabel='Previous page'
            disabled={page <= 1}
            onClick={() => setPage((value) => value - 1)}
          />
          <span className='text-label text-foreground-secondary'>
            {page} / {pages || '…'}
          </span>
          <IconButton
            icon={ChevronRight}
            ariaLabel='Next page'
            disabled={page >= pages}
            onClick={() => setPage((value) => value + 1)}
          />
        </>
      }
    >
      <div
        ref={measure}
        className='size-full overflow-auto overscroll-contain p-4'
      >
        <Document
          file={props.src}
          options={options}
          onLoadSuccess={({ numPages }) => setPages(numPages)}
          onLoadError={() => setFailed(true)}
          onSourceError={() => setFailed(true)}
          loading={<p role='status'>Loading preview…</p>}
        >
          {width > 0 ? (
            <Page
              pageNumber={page}
              width={width}
              scale={scale}
              renderTextLayer={false}
              renderAnnotationLayer={false}
              onLoadError={() => setFailed(true)}
              onRenderError={() => setFailed(true)}
            />
          ) : null}
        </Document>
      </div>
    </DocumentSurface>
  );
}
