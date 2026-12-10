import { useRef, useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { RenderLayer, usePictureState } from '@embedpdf/react/render';
import {
  SelectionLayer,
  useSelection,
  useSelectionEvent,
} from '@embedpdf/react/selection';
import {
  Scrollbar,
  Stage,
  useStage,
  useStageState,
} from '@embedpdf/react/stage';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { ChevronLeft, ChevronRight } from '@repo/ui-kit/icons';
import {
  DocumentSurface,
  FailedPreview,
  type DocumentRendererProps,
} from '../../DocumentSurface';
import { PdfFallbackFontLoader } from './PdfFallbackFontLoader';
import { usePdfZoom } from './usePdfZoom';

/** Report a page the engine couldn't draw once, so the whole preview fails as one. */
function PictureFailure({ onError }: { onError(error: unknown): void }) {
  useMountEffect(() => onError(new Error('The PDF page could not be drawn')));
  return null;
}

function PdfPage({
  pageIndex,
  onError,
}: {
  pageIndex: number;
  onError(error: unknown): void;
}) {
  const { status } = usePictureState();
  return (
    <div
      data-preview-content
      role='region'
      aria-label={`PDF page ${pageIndex + 1}`}
      className='absolute inset-0'
    >
      <RenderLayer />
      {/* Opaque highlight multiplied over the page keeps text legible under it. */}
      <div className='pointer-events-none absolute inset-0 mix-blend-multiply'>
        <SelectionLayer />
      </div>
      {status === 'error' && <PictureFailure onError={onError} />}
    </div>
  );
}

/**
 * The viewer's own clipboard answers copies on `document` and leaves them to propagate, so the
 * editor's window-level copy would then overwrite them. Answer copies made inside the preview
 * here, synchronously from text read when the selection changed (WebKit, local files).
 */
function PdfTextCopy({ children }: { children: ReactNode }) {
  const selection = useSelection();
  const root = useRef<HTMLDivElement>(null);
  const text = useRef('');
  const generation = useRef(0);
  useSelectionEvent(
    (capability) => capability.onChanged,
    () => {
      const current = ++generation.current;
      text.current = '';
      if (!selection.hasSelection() || !selection.canCopy()) return;
      selection.readText().then(
        (selected) => {
          if (current === generation.current) text.current = selected;
        },
        () => {},
      );
    },
  );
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

export function PdfViewport(props: DocumentRendererProps) {
  const { onClose } = props;
  const stage = useStage();
  const pageIndex = useStageState((state) => state.currentPageIndex);
  const pageCount = useStageState((state) => state.pageCount);
  const zoom = usePdfZoom();
  const [error, setError] = useState<unknown>(null);
  if (error) return <FailedPreview {...props} error={error} />;
  return (
    <PdfTextCopy>
      <DocumentSurface
        zoom={zoom}
        onClose={onClose}
        navigation={
          <>
            <IconButton
              icon={ChevronLeft}
              ariaLabel='Previous page'
              disabled={pageIndex <= 0}
              onClick={() => stage.previousPage()}
            />
            <span className='text-label text-foreground-secondary'>
              {pageIndex + 1} / {pageCount || '…'}
            </span>
            <IconButton
              icon={ChevronRight}
              ariaLabel='Next page'
              disabled={pageIndex >= pageCount - 1}
              onClick={() => stage.nextPage()}
            />
          </>
        }
      >
        <div data-preview-background className='size-full select-none'>
          <Stage
            className='size-full'
            overlay={
              <>
                <Scrollbar axis='y' />
                <Scrollbar axis='x' />
              </>
            }
          >
            {(page) => (
              <PdfPage pageIndex={page.pageIndex} onError={setError} />
            )}
          </Stage>
        </div>
        <PdfFallbackFontLoader />
      </DocumentSurface>
    </PdfTextCopy>
  );
}
