import { useQuery } from '@tanstack/react-query';
import {
  DocxEditorViewer,
  parseDocxForViewer,
  setWasmSource,
  useDocxEditor,
  type ParsedDocxDocument,
} from '@extend-ai/react-docx';
import wasmUrl from '@extend-ai/react-docx/docx_wasm_bg.wasm?url';
import {
  DocumentSurface,
  FailedPreview,
  type DocumentRendererProps,
} from '../DocumentSurface';
import { usePreviewBytes } from '../usePreviewBytes';
import { previewDocumentQueryOptions } from '../filePreviewCache';
import { docxImportOptions } from './docx/docxImportOptions';

setWasmSource(wasmUrl);

function ReadyDocx({
  document,
  ...props
}: DocumentRendererProps & { document: ParsedDocxDocument }) {
  const editor = useDocxEditor({ document });
  return (
    <DocumentSurface
      onClose={props.onClose}
      flow='pages'
      contentSelector='[data-docx-page-surface]'
    >
      <DocxEditorViewer
        editor={editor}
        mode='read-only'
        deferInitialPaginationPaint
        loadingState={
          <p role='status' className='p-4'>
            Loading preview…
          </p>
        }
        zoom={100}
        pageBackgroundColor='#fff'
        pageGapBackgroundColor='transparent'
        showComments={false}
        showTrackedChanges={false}
        renderContextMenu={() => null}
        renderTableContextMenu={() => null}
        style={{ width: '100%' }}
      />
    </DocumentSurface>
  );
}

export default function DocxDocument(props: DocumentRendererProps) {
  const bytes = usePreviewBytes(props.src);
  const parsed = useQuery(
    previewDocumentQueryOptions(props.src, bytes.snapshot, (buffer, signal) =>
      parseDocxForViewer(buffer, {
        ...docxImportOptions,
        signal,
        // The mounted editor owns font resources and releases them on close.
        loadEmbeddedFonts: false,
      }),
    ),
  );
  if (bytes.isError || parsed.isError)
    return <FailedPreview {...props} error={bytes.error ?? parsed.error} />;
  return bytes.data && parsed.data ? (
    <ReadyDocx {...props} document={parsed.data.document} />
  ) : (
    <DocumentSurface onClose={props.onClose}>
      <p role='status' className='p-4'>
        Loading preview…
      </p>
    </DocumentSurface>
  );
}
