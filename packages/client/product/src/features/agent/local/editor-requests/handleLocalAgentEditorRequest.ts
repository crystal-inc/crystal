import type {
  LocalAgentEditorRequest,
  LocalAgentGeometryResult,
  LocalAgentRenderResult,
} from '@repo/api-contracts/local-ai/helper';
import { createSceneRasterizer, type SceneRasterizerV1 } from '@repo/renderer';
import {
  getActiveTextLayoutMetricsProvider,
  type TextLayoutMetricsProvider,
} from '@repo/renderer/text-metrics';
import type { WorkspaceDoc } from '@repo/workspace';
import { getClientHost, LocalAgentEditorRequestError } from '@/platform';
import { getWorkspaceDocumentImageReader } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { editorFontResourceSource, type FontResourceSource } from './localEditorFonts';
import { measureLocalGeometry } from './measureLocalGeometry';
import { renderLocalLook } from './renderLocalLook';

export type LocalAgentEditorRequestHandler = (
  request: LocalAgentEditorRequest,
  signal: AbortSignal,
) => Promise<LocalAgentGeometryResult | LocalAgentRenderResult>;

export interface LocalAgentEditorRequestDeps {
  /** The open local document with this id, if any. */
  findDocument(documentId: string): WorkspaceDoc | undefined;
  /** The canvas's canonical text metrics, read per request; `null` until it is ready. */
  provider(): TextLayoutMetricsProvider | null;
  rasterizer(): SceneRasterizerV1;
  readonly fonts: FontResourceSource;
}

/**
 * Answers one thing the on-device agent asks of the editor. The request names an open local
 * document (an unknown one is `unavailable`), but what is measured or drawn is the design text
 * the request carries; the document only serves its images.
 */
export async function handleLocalAgentEditorRequest(
  request: LocalAgentEditorRequest,
  signal: AbortSignal,
  deps: LocalAgentEditorRequestDeps,
): Promise<LocalAgentGeometryResult | LocalAgentRenderResult> {
  const doc = deps.findDocument(request.documentId);
  if (!doc)
    throw new LocalAgentEditorRequestError(
      'unavailable',
      'the document is not open in the editor',
    );
  signal.throwIfAborted();
  if (request.op === 'geometry')
    return measureLocalGeometry(request, {
      provider: deps.provider(),
      fonts: deps.fonts,
      signal,
    });
  const reader = getWorkspaceDocumentImageReader(doc);
  return renderLocalLook(request, {
    provider: deps.provider(),
    rasterizer: deps.rasterizer(),
    fonts: deps.fonts,
    signal,
    images: async (key) =>
      (await (reader ? reader(key) : doc.loadImage(key))) ?? undefined,
  });
}

/** The editor's handler over its open local documents: canvas metrics, fonts and renderer. */
export function createLocalAgentEditorRequestHandler(
  findDocument: (documentId: string) => WorkspaceDoc | undefined,
): LocalAgentEditorRequestHandler {
  let rasterizer: SceneRasterizerV1 | undefined;
  const deps: LocalAgentEditorRequestDeps = {
    findDocument,
    provider: getActiveTextLayoutMetricsProvider,
    rasterizer: () =>
      (rasterizer ??= createSceneRasterizer(getClientHost().detachedRenderer)),
    fonts: editorFontResourceSource,
  };
  return (request, signal) => handleLocalAgentEditorRequest(request, signal, deps);
}
