import { useState } from 'react';
import { ReactPptxViewer, setWasmSource } from '@extend-ai/react-pptx';
import '@extend-ai/react-pptx/styles.css';
import wasmUrl from '@extend-ai/react-pptx/pptx_wasm_bg.wasm?url';
import {
  DocumentSurface,
  FailedPreview,
  type DocumentRendererProps,
} from '../DocumentSurface';
import { usePreviewBytes } from '../queries/usePreviewBytes';

setWasmSource(wasmUrl);

function ReadySlides({
  bytes,
  ...props
}: DocumentRendererProps & { bytes: ArrayBuffer }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <FailedPreview {...props} />;
  return (
    <DocumentSurface
      onClose={props.onClose}
      contentSelector='[data-rpv-slide-index]'
    >
      <ReactPptxViewer
        className='file-preview-slides'
        style={{ height: '100%' }}
        source={bytes}
        mode='continuous'
        zoom='fit-width'
        showToolbar={false}
        showThumbnails={false}
        showNotes={false}
        showDiagnostics={false}
        showSlideLabels={false}
        height='100%'
        onError={() => setFailed(true)}
      />
    </DocumentSurface>
  );
}

export default function PptxDocument(props: DocumentRendererProps) {
  const query = usePreviewBytes(props.src);
  if (query.isError) return <FailedPreview {...props} />;
  return query.data ? (
    <ReadySlides {...props} bytes={query.data} />
  ) : (
    <DocumentSurface onClose={props.onClose}>
      <p role='status' className='p-4'>
        Loading preview…
      </p>
    </DocumentSurface>
  );
}
