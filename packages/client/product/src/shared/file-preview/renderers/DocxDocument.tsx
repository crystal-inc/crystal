import {
  DocxEditorViewer,
  parseDocxForViewer,
  setWasmSource,
  useDocxEditor,
  type ParsedDocxDocument,
} from '@extend-ai/react-docx';
import parser from '@extend-ai/react-docx/docx_wasm_bg.wasm?preview-runtime';
import {
  DocumentSurface,
  FailedPreview,
  LoadingPreview,
  PreviewLoadingStatus,
  type DocumentRendererProps,
} from '../DocumentSurface';
import { usePreviewBytes } from '../queries/usePreviewBytes';
import { usePreviewDocument } from '../queries/filePreviewCache';
import { docxImportOptions } from './docx/docxImportOptions';
import { preparePreviewRuntime } from './office/preparePreviewRuntime';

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
        loadingState={<PreviewLoadingStatus />}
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
  const parsed = usePreviewDocument(
    props.src,
    bytes.snapshot,
    async (buffer, signal) => {
      await preparePreviewRuntime(parser, setWasmSource);
      return parseDocxForViewer(buffer, {
        ...docxImportOptions,
        signal,
        // The mounted editor owns font resources and releases them on close.
        loadEmbeddedFonts: false,
      });
    },
  );
  if (bytes.isError || parsed.isError)
    return <FailedPreview {...props} error={bytes.error ?? parsed.error} />;
  return bytes.data && parsed.data ? (
    <ReadyDocx {...props} document={parsed.data.document} />
  ) : (
    <LoadingPreview onClose={props.onClose} />
  );
}
