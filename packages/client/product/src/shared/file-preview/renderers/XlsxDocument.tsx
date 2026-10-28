import {
  XlsxViewer,
  setWasmSource,
  useXlsxViewerController,
} from '@extend-ai/react-xlsx';
import wasmUrl from '@extend-ai/react-xlsx/duke_sheets_wasm_bg.wasm?url';
import {
  DocumentSurface,
  FailedPreview,
  type DocumentRendererProps,
} from '../DocumentSurface';
import { usePreviewBytes } from '../usePreviewBytes';

setWasmSource(wasmUrl);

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
      zoom={{
        fitted: controller.zoomScale === controller.defaultZoomScale,
        zoomIn: controller.zoomIn,
        zoomOut: controller.zoomOut,
        fit: controller.resetZoom,
      }}
    >
      <div className='size-full p-4'>
        <XlsxViewer
          controller={controller}
          readOnly
          allowResizeInReadOnly={false}
          showDefaultToolbar={false}
          renderContextMenu={() => null}
          renderTableHeaderMenu={() => null}
          height='100%'
          isDark={false}
          // Static slots mount eagerly; create the failure view only for an actual error.
          errorState={(error) => <FailedPreview {...props} error={error} />}
        />
      </div>
    </DocumentSurface>
  );
}

export default function XlsxDocument(props: DocumentRendererProps) {
  const query = usePreviewBytes(props.src);
  if (query.isError) return <FailedPreview {...props} />;
  return query.data ? (
    <ReadyWorkbook {...props} bytes={query.data} />
  ) : (
    <DocumentSurface onClose={props.onClose}>
      <p role='status' className='p-4'>
        Loading preview…
      </p>
    </DocumentSurface>
  );
}
