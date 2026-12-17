import { Component, lazy, Suspense, type ReactNode } from 'react';
import type { FilePreviewKind } from './filePreviewKind';
import {
  FailedPreview,
  LoadingPreview,
  type DocumentRendererProps,
} from './DocumentSurface';

const RENDERERS = {
  text: lazy(() => import('./renderers/TextDocument')),
  markdown: lazy(() => import('./renderers/TextDocument')),
  pdf: lazy(() => import('./renderers/PdfDocument')),
  docx: lazy(() => import('./renderers/DocxDocument')),
  xlsx: lazy(() => import('./renderers/XlsxDocument')),
  pptx: lazy(() => import('./renderers/PptxDocument')),
};

class PreviewBoundary extends Component<
  DocumentRendererProps & { children: ReactNode },
  { failed: boolean; error?: unknown }
> {
  state: { failed: boolean; error?: unknown } = { failed: false };
  static getDerivedStateFromError(error: unknown) {
    return { failed: true, error };
  }
  render() {
    return this.state.failed ? (
      <FailedPreview {...this.props} error={this.state.error} />
    ) : (
      this.props.children
    );
  }
}

export default function DocumentViewport({
  kind,
  ...props
}: DocumentRendererProps & {
  kind: Exclude<FilePreviewKind, 'image' | 'video'>;
}) {
  const Renderer = RENDERERS[kind];
  return (
    <PreviewBoundary {...props}>
      <Suspense fallback={<LoadingPreview onClose={props.onClose} />}>
        <Renderer {...props} kind={kind} />
      </Suspense>
    </PreviewBoundary>
  );
}
