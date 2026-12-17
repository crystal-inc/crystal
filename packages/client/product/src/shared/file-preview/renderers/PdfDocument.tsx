import { useState } from 'react';
import { DocumentGate, Viewer } from '@embedpdf/react/runtime';
import {
  FailedPreview,
  LoadingPreview,
  type DocumentRendererProps,
} from '../DocumentSurface';
import { usePreviewBytes } from '../queries/usePreviewBytes';
import { createPdfEngine, PDF_PLUGINS } from './pdf/PdfEngine';
import { PdfViewport } from './pdf/PdfViewport';

/** The viewer owns its engine: closing the preview closes the document, then ends its worker. */
function ReadyPdf({
  bytes,
  ...props
}: DocumentRendererProps & { bytes: ArrayBuffer }) {
  const [documents] = useState(() => [
    {
      source: { kind: 'bytes' as const, bytes: bytes.slice(0) },
      name: props.name,
    },
  ]);
  return (
    <Viewer
      engine={createPdfEngine}
      plugins={PDF_PLUGINS}
      initialDocuments={documents}
      page={{ background: '#fff', shadow: 'none' }}
      fallback={<LoadingPreview onClose={props.onClose} />}
      renderError={(error) => <FailedPreview {...props} error={error} />}
    >
      <DocumentGate
        fallback={<LoadingPreview onClose={props.onClose} />}
        // The preview has no password prompt: a locked PDF fails like an unreadable one.
        locked={(document) => <FailedPreview {...props} error={document} />}
        error={(document) => <FailedPreview {...props} error={document} />}
      >
        <PdfViewport {...props} />
      </DocumentGate>
    </Viewer>
  );
}

export default function PdfDocument(props: DocumentRendererProps) {
  const bytes = usePreviewBytes(props.src);
  if (bytes.isError) return <FailedPreview {...props} error={bytes.error} />;
  return bytes.data ? (
    <ReadyPdf key={props.src} {...props} bytes={bytes.data} />
  ) : (
    <LoadingPreview onClose={props.onClose} />
  );
}
