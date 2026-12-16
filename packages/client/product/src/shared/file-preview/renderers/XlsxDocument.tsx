import {
  XlsxViewer,
  setWasmSource,
  useXlsxViewerController,
} from '@extend-ai/react-xlsx';
import parser from '@extend-ai/react-xlsx/duke_sheets_wasm_bg.wasm?preview-runtime';
import { useQuery } from '@tanstack/react-query';
import {
  DocumentSurface,
  FailedPreview,
  LoadingPreview,
  PreviewLoadingStatus,
  type DocumentRendererProps,
} from '../DocumentSurface';
import { usePreviewBytes } from '../queries/usePreviewBytes';
import { preparePreviewRuntime } from './office/preparePreviewRuntime';

function ReadyWorkbook({
  bytes,
  ...props
}: DocumentRendererProps & { bytes: ArrayBuffer }) {
  const controller = useXlsxViewerController({
    file: bytes,
    fileName: props.name,
    readOnly: true,
    allowResizeInReadOnly: false,
    useWorker: true,
  });
  if (controller.error)
    return <FailedPreview {...props} error={controller.error} />;
  return (
    <DocumentSurface
      onClose={props.onClose}
      contentSelector='.file-preview-workbook'
    >
      {/* Hidden while the workbook parses: its empty sheet would cover the centred status. */}
      <div
        className={`size-full p-4 ${controller.isLoading ? 'invisible' : ''}`}
      >
        <XlsxViewer
          className='file-preview-workbook'
          controller={controller}
          readOnly
          allowResizeInReadOnly={false}
          showDefaultToolbar={false}
          renderContextMenu={() => null}
          renderTableHeaderMenu={() => null}
          height='100%'
          isDark={false}
          loadingState={<PreviewLoadingStatus />}
          // Static slots mount eagerly; create the failure view only for an actual error.
          errorState={(error) => <FailedPreview {...props} error={error} />}
        />
      </div>
    </DocumentSurface>
  );
}

export default function XlsxDocument(props: DocumentRendererProps) {
  const query = usePreviewBytes(props.src);
  const runtime = useQuery({
    queryKey: ['file-preview-runtime', parser.url],
    queryFn: () =>
      preparePreviewRuntime(parser, setWasmSource).then(() => true),
    staleTime: Infinity,
    retry: false,
  });
  if (runtime.isError)
    return <FailedPreview {...props} error={runtime.error} />;
  if (query.isError) return <FailedPreview {...props} />;
  return query.data && runtime.data ? (
    <ReadyWorkbook {...props} bytes={query.data} />
  ) : (
    <LoadingPreview onClose={props.onClose} />
  );
}
