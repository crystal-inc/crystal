import { useRef, useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  GlobalPointerProvider,
  PagePointerProvider,
} from '@embedpdf/plugin-interaction-manager/react';
import { Scroller, useScroll } from '@embedpdf/plugin-scroll/react';
import {
  TextSelection,
  useSelectionCapability,
  type SelectionScope,
} from '@embedpdf/plugin-selection/react';
import { TilingLayer } from '@embedpdf/plugin-tiling/react';
import { Viewport } from '@embedpdf/plugin-viewport/react';
import { useZoom, ZoomMode } from '@embedpdf/plugin-zoom/react';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { ChevronLeft, ChevronRight } from '@repo/ui-kit/icons';
import {
  DocumentSurface,
  FailedPreview,
  type DocumentRendererProps,
} from '../../DocumentSurface';
import { PdfPageImage } from './PdfPageImage';

/** Native copy events keep clipboard access synchronous, including WebKit/local files. */
function PdfTextCopy({
  selection,
  children,
}: {
  selection: SelectionScope;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const text = useRef('');
  useMountEffect(() => {
    let generation = 0;
    const unsubscribe = selection.onSelectionChange(() => {
      const current = ++generation;
      text.current = '';
      selection.getSelectedText().wait(
        (lines) => {
          if (current === generation) text.current = lines.join('\n');
        },
        () => {},
      );
    });
    return () => {
      generation++;
      unsubscribe();
    };
  });
  return (
    <div
      ref={root}
      role='region'
      aria-label='PDF preview'
      tabIndex={0}
      className='size-full outline-none'
      onPointerDownCapture={(event) => {
        if (
          !(event.target instanceof Element && event.target.closest('button'))
        )
          root.current?.focus({ preventScroll: true });
      }}
      onCopy={(event) => {
        if (!text.current) return;
        event.preventDefault();
        event.stopPropagation();
        event.clipboardData.setData('text/plain', text.current);
      }}
    >
      {children}
    </div>
  );
}

export function PdfViewport(
  props: DocumentRendererProps & { documentId: string },
) {
  const { documentId, onClose } = props;
  const { state: scrollState, provides: scroll } = useScroll(documentId);
  const { state: zoomState, provides: zoom } = useZoom(documentId);
  const { provides: selections } = useSelectionCapability();
  const [relativeZoom, setRelativeZoom] = useState(1);
  const [error, setError] = useState<unknown>(null);
  const changeZoom = (factor: number) => {
    const next = Math.max(0.25, Math.min(4, relativeZoom * factor));
    zoom?.requestZoom((zoomState.currentZoomLevel * next) / relativeZoom);
    setRelativeZoom(next);
  };
  if (error) return <FailedPreview {...props} error={error} />;
  const preview = (
    <DocumentSurface
      onClose={onClose}
      zoom={{
        fitted: relativeZoom === 1,
        zoomIn: () => changeZoom(1.25),
        zoomOut: () => changeZoom(1 / 1.25),
        fit: () => {
          setRelativeZoom(1);
          zoom?.requestZoom(ZoomMode.FitWidth);
        },
      }}
      navigation={
        <>
          <IconButton
            icon={ChevronLeft}
            ariaLabel='Previous page'
            disabled={scrollState.currentPage <= 1}
            onClick={() => scroll?.scrollToPreviousPage('instant')}
          />
          <span className='text-label text-foreground-secondary'>
            {scrollState.currentPage} / {scrollState.totalPages || '…'}
          </span>
          <IconButton
            icon={ChevronRight}
            ariaLabel='Next page'
            disabled={scrollState.currentPage >= scrollState.totalPages}
            onClick={() => scroll?.scrollToNextPage('instant')}
          />
        </>
      }
    >
      <Viewport
        documentId={documentId}
        className='select-none overscroll-contain'
      >
        <GlobalPointerProvider documentId={documentId}>
          <Scroller
            documentId={documentId}
            renderPage={({ pageIndex, width, height }) => (
              <PagePointerProvider
                key={pageIndex}
                documentId={documentId}
                pageIndex={pageIndex}
                role='region'
                aria-label={`PDF page ${pageIndex + 1}`}
                style={{
                  position: 'relative',
                  width,
                  height,
                  background: '#fff',
                }}
              >
                <PdfPageImage
                  documentId={documentId}
                  pageIndex={pageIndex}
                  scale={Math.min(zoomState.currentZoomLevel, 1)}
                  onError={setError}
                />
                <TilingLayer documentId={documentId} pageIndex={pageIndex} />
                <TextSelection documentId={documentId} pageIndex={pageIndex} />
              </PagePointerProvider>
            )}
          />
        </GlobalPointerProvider>
      </Viewport>
    </DocumentSurface>
  );
  return selections ? (
    <PdfTextCopy selection={selections.forDocument(documentId)}>
      {preview}
    </PdfTextCopy>
  ) : (
    preview
  );
}
