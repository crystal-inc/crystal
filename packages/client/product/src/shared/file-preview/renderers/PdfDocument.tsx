import { useState } from 'react';
import { createPluginRegistration } from '@embedpdf/core';
import {
  DocumentManagerPluginPackage,
  useActiveDocument,
} from '@embedpdf/plugin-document-manager/react';
import { InteractionManagerPluginPackage } from '@embedpdf/plugin-interaction-manager/react';
import { RenderPluginPackage } from '@embedpdf/plugin-render/react';
import { ScrollPluginPackage } from '@embedpdf/plugin-scroll/react';
import { SelectionPluginPackage } from '@embedpdf/plugin-selection/react';
import { TilingPluginPackage } from '@embedpdf/plugin-tiling/react';
import { ViewportPluginPackage } from '@embedpdf/plugin-viewport/react';
import { ZoomMode, ZoomPluginPackage } from '@embedpdf/plugin-zoom/react';
import { FailedPreview, type DocumentRendererProps } from '../DocumentSurface';
import { usePreviewBytes } from '../queries/usePreviewBytes';
import { LoadingPdf, PdfRuntime } from './pdf/PdfEngine';
import { PdfViewport } from './pdf/PdfViewport';

function ActivePdf(props: DocumentRendererProps) {
  const { activeDocumentId, activeDocument } = useActiveDocument();
  if (activeDocument?.status === 'error') return <FailedPreview {...props} />;
  return activeDocumentId && activeDocument?.status === 'loaded' ? (
    <PdfViewport
      key={activeDocumentId}
      {...props}
      documentId={activeDocumentId}
    />
  ) : (
    <LoadingPdf {...props} />
  );
}
function ReadyPdf({
  bytes,
  ...props
}: DocumentRendererProps & { bytes: ArrayBuffer }) {
  const [plugins] = useState(() => [
    createPluginRegistration(DocumentManagerPluginPackage, {
      initialDocuments: [{ buffer: bytes.slice(0), name: props.name }],
    }),
    createPluginRegistration(ViewportPluginPackage, { viewportGap: 16 }),
    createPluginRegistration(ScrollPluginPackage, {
      defaultPageGap: 16,
      defaultBufferSize: 1,
    }),
    createPluginRegistration(RenderPluginPackage),
    createPluginRegistration(TilingPluginPackage, {
      tileSize: 768,
      overlapPx: 2.5,
      extraRings: 0,
    }),
    createPluginRegistration(InteractionManagerPluginPackage),
    createPluginRegistration(SelectionPluginPackage, {
      marquee: { enabled: false },
    }),
    createPluginRegistration(ZoomPluginPackage, {
      defaultZoomLevel: ZoomMode.FitWidth,
    }),
  ]);
  return (
    <PdfRuntime {...props} plugins={plugins}>
      <ActivePdf {...props} />
    </PdfRuntime>
  );
}

export default function PdfDocument(props: DocumentRendererProps) {
  const bytes = usePreviewBytes(props.src);
  if (bytes.isError) return <FailedPreview {...props} error={bytes.error} />;
  return bytes.data ? (
    <ReadyPdf key={props.src} {...props} bytes={bytes.data} />
  ) : (
    <LoadingPdf {...props} />
  );
}
