import {
  useRef,
  useState,
  type ReactNode,
  type ComponentProps,
  type RefObject,
} from 'react';
import { useDocumentState } from '@embedpdf/core/react';
import {
  restorePosition,
  transformSize,
  type Rotation,
} from '@embedpdf/models';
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
import { Viewport, useViewportElement } from '@embedpdf/plugin-viewport/react';
import { useZoom } from '@embedpdf/plugin-zoom/react';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { ChevronLeft, ChevronRight } from '@repo/ui-kit/icons';
import {
  DocumentSurface,
  FailedPreview,
  type DocumentRendererProps,
} from '../../DocumentSurface';
import { PdfPageImage } from './PdfPageImage';

/** Pointer coordinates must include the preview stage's outer geometric scale. */
function PreviewPage(props: ComponentProps<typeof PagePointerProvider>) {
  const state = useDocumentState(props.documentId);
  const page = state?.document?.pages[props.pageIndex];
  const rotation = (((page?.rotation ?? 0) + (state?.rotation ?? 0)) %
    4) as Rotation;
  const scale = state?.scale ?? 1;
  return (
    <PagePointerProvider
      {...props}
      convertEventToPoint={(event, element) => {
        const rect = element.getBoundingClientRect();
        const position = {
          x: ((event.clientX - rect.left) * element.offsetWidth) / rect.width,
          y: ((event.clientY - rect.top) * element.offsetHeight) / rect.height,
        };
        return restorePosition(
          transformSize(page?.size ?? { width: 0, height: 0 }, rotation, scale),
          position,
          rotation,
          scale,
        );
      }}
    />
  );
}

/** Share the renderer-owned scrollport with the geometric preview stage. */
function PdfScrollportBinding({
  scrollportRef,
}: {
  scrollportRef: RefObject<HTMLDivElement | null>;
}) {
  const viewport = useViewportElement();
  useMountEffect(() => {
    scrollportRef.current = viewport?.current ?? null;
    return () => {
      scrollportRef.current = null;
    };
  });
  return null;
}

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
          if (current === generation) {
            text.current = lines.join('\n');
          }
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
  const scrollportRef = useRef<HTMLDivElement | null>(null);
  const { state: zoomState } = useZoom(documentId);
  const { provides: selections } = useSelectionCapability();
  const [error, setError] = useState<unknown>(null);
  if (error) return <FailedPreview {...props} error={error} />;
  const preview = (
    <DocumentSurface
      flow='scroll-viewport'
      scrollport={scrollportRef}
      onClose={onClose}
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
        data-preview-background
        documentId={documentId}
        className='select-none overscroll-contain'
      >
        <PdfScrollportBinding scrollportRef={scrollportRef} />
        <GlobalPointerProvider documentId={documentId}>
          <Scroller
            data-preview-background
            documentId={documentId}
            renderPage={({ pageIndex, width, height }) => (
              <PreviewPage
                key={pageIndex}
                documentId={documentId}
                pageIndex={pageIndex}
                data-preview-content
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
              </PreviewPage>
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
