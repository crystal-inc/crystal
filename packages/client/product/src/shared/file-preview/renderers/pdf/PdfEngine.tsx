import { useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { PluginRegistry, type PluginBatchRegistrations } from '@embedpdf/core';
import { PDFContext, type PDFContextState } from '@embedpdf/core/react';
import { createPdfiumEngine } from '@embedpdf/engines/pdfium-worker-engine';
import { cdnFontConfig, type FontEntry } from '@embedpdf/engines/pdfium';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import {
  DocumentSurface,
  FailedPreview,
  type DocumentRendererProps,
} from '../../DocumentSurface';

/** Keep Extend's font fallback coverage while replacing its CDN with bundled files. */
function localFont(entry: FontEntry): FontEntry {
  const url = (value: string) =>
    value.replace(
      /^https:\/\/cdn\.jsdelivr\.net\/npm\/@embedpdf\/fonts-([^@/]+)@[^/]+\/fonts\//,
      new URL('/preview-assets/pdf-fonts/$1/', window.location.href).href,
    );
  if (typeof entry === 'string') return url(entry);
  if (Array.isArray(entry))
    return entry.map((font) => ({ ...font, url: url(font.url) }));
  return { ...entry, url: url(entry.url) };
}

export function LoadingPdf({ onClose }: DocumentRendererProps) {
  return (
    <DocumentSurface onClose={onClose}>
      <p role='status' className='p-4'>
        Loading preview…
      </p>
    </DocumentSurface>
  );
}

/** Own the registry and worker together: close documents before terminating their engine. */
export function PdfRuntime({
  plugins,
  children,
  ...props
}: DocumentRendererProps & {
  plugins: PluginBatchRegistrations;
  children: ReactNode;
}) {
  const [context, setContext] = useState<PDFContextState | null>(null);
  const [error, setError] = useState<unknown>(null);
  useMountEffect(() => {
    const engine = createPdfiumEngine(
      new URL(wasmUrl, window.location.href).href,
      {
        fontFallback: {
          fonts: Object.fromEntries(
            Object.entries(cdnFontConfig.fonts).map(([charset, entry]) => [
              charset,
              localFont(entry),
            ]),
          ),
        },
      },
    );
    const registry = new PluginRegistry(engine);
    registry.registerPluginBatch(plugins);
    let disposed = false;
    let unsubscribe = () => {};
    const initialize = async () => {
      await registry.initialize();
      await registry.pluginsReady();
      if (disposed) return;
      const store = registry.getStore();
      const publish = () => {
        const coreState = store.getState().core;
        const { activeDocumentId, documents, documentOrder } = coreState;
        setContext({
          registry,
          coreState,
          isInitializing: false,
          pluginsReady: true,
          activeDocumentId,
          activeDocument: activeDocumentId
            ? (documents[activeDocumentId] ?? null)
            : null,
          documents,
          documentStates: documentOrder
            .map((id) => documents[id])
            .filter((document) => document !== undefined),
        });
      };
      unsubscribe = store.subscribe((_action, state, previous) => {
        if (state.core !== previous.core) publish();
      });
      publish();
    };
    void initialize().catch((failure: unknown) => {
      if (!disposed) setError(failure);
    });
    return () => {
      disposed = true;
      unsubscribe();
      void registry
        .destroy()
        .finally(() => engine.destroy())
        .catch(() => {});
    };
  });
  if (error) return <FailedPreview {...props} error={error} />;
  return context ? (
    <PDFContext.Provider value={context}>{children}</PDFContext.Provider>
  ) : (
    <LoadingPdf {...props} />
  );
}
