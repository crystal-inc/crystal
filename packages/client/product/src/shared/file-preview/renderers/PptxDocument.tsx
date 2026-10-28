import { useState } from 'react';
import {
  ReactPptxViewer,
  setWasmSource,
  type ViewerZoomLevel,
} from '@extend-ai/react-pptx';
import '@extend-ai/react-pptx/styles.css';
import wasmUrl from '@extend-ai/react-pptx/pptx_wasm_bg.wasm?url';
import {
  DocumentSurface,
  FailedPreview,
  type DocumentRendererProps,
} from '../DocumentSurface';
import { usePreviewBytes } from '../usePreviewBytes';

setWasmSource(wasmUrl);

function ReadySlides({
  bytes,
  ...props
}: DocumentRendererProps & { bytes: ArrayBuffer }) {
  const [zoom, setZoom] = useState<ViewerZoomLevel>('fit-width');
  const [resolvedZoom, setResolvedZoom] = useState(100);
  const [failed, setFailed] = useState(false);
  if (failed) return <FailedPreview {...props} />;
  return (
    <DocumentSurface
      onClose={props.onClose}
      zoom={{
        fitted: zoom === 'fit-width',
        fit: () => setZoom('fit-width'),
        zoomIn: () => setZoom(Math.min(400, resolvedZoom * 1.25)),
        zoomOut: () => setZoom(Math.max(25, resolvedZoom / 1.25)),
      }}
    >
      <ReactPptxViewer
        source={bytes}
        mode='continuous'
        zoom={zoom}
        onZoomChange={(value) => setResolvedZoom(value.resolvedZoom)}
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
