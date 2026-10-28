import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  DocxEditorViewer,
  parseDocxForViewer,
  setWasmSource,
  useDocxEditor,
  type ParsedDocxDocument,
  type ViewerZoomLevel,
} from '@extend-ai/react-docx';
import wasmUrl from '@extend-ai/react-docx/docx_wasm_bg.wasm?url';
import {
  DocumentSurface,
  FailedPreview,
  type DocumentRendererProps,
} from '../DocumentSurface';
import { usePreviewBytes } from '../usePreviewBytes';

setWasmSource(wasmUrl);

function ReadyDocx({
  document,
  ...props
}: DocumentRendererProps & { document: ParsedDocxDocument }) {
  const editor = useDocxEditor({ document });
  const [zoom, setZoom] = useState<ViewerZoomLevel>('fit-width');
  const [resolvedZoom, setResolvedZoom] = useState(100);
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
      <DocxEditorViewer
        editor={editor}
        mode='read-only'
        zoom={zoom}
        onZoomChange={(value) => setResolvedZoom(value.resolvedZoom)}
        pageBackgroundColor='#fff'
        pageGapBackgroundColor='var(--app-surface-bg)'
        showComments={false}
        showTrackedChanges={false}
        renderContextMenu={() => null}
        renderTableContextMenu={() => null}
        style={{ width: '100%', height: '100%' }}
      />
    </DocumentSurface>
  );
}

export default function DocxDocument(props: DocumentRendererProps) {
  const bytes = usePreviewBytes(props.src);
  const parsed = useQuery({
    queryKey: ['file-preview-docx', props.src],
    enabled: !!bytes.data,
    queryFn: () => parseDocxForViewer(bytes.data!, { useWorker: 'required' }),
    retry: false,
    gcTime: 0,
    staleTime: 0,
  });
  if (bytes.isError || parsed.isError) return <FailedPreview {...props} />;
  return parsed.data ? (
    <ReadyDocx {...props} document={parsed.data} />
  ) : (
    <DocumentSurface onClose={props.onClose}>
      <p role='status' className='p-4'>
        Loading preview…
      </p>
    </DocumentSurface>
  );
}
