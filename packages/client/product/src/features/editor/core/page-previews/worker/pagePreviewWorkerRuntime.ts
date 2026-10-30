import * as Y from 'yjs';
import { createCacheScope } from '@repo/shared';
// Imported with the worker, not on demand: an inlined worker loads no chunks.
import createRenderCore from '@repo/render-core/dist/render_core.js';
import { fontTupleKey, scanDocFontUsages } from '@repo/engine/nodes';
import { getPrimaryContent } from '@repo/engine/scene';
import { workspacePageFingerprints } from '@repo/crystal-format';
import { pagePreviewBackground, WorkspaceDoc } from '@repo/workspace';
import {
  createPreviewRenderCoreHost,
  WORKSPACE_PREVIEW_WEBGL_ATTRIBUTES,
} from '../../render-core/previewRenderCoreHost';
import {
  createPreviewHostLease,
  type PreviewHostLease,
} from '../../../../workspace-preview/generation/PreviewHostLease';
import type { PreviewFontSource } from '../../../../workspace-preview/generation/previewFontSource';
import { renderPreviewPage } from '../../../../workspace-preview/generation/renderWorkspacePreviewJob';
import type { PreviewFontResource } from '../../../../workspace-preview/generation/types';
import {
  PAGE_PREVIEW_FRAMING,
  pagePreviewRenderDependencies,
} from '../pagePreviewRendering';
import {
  pagePreviewFontFaceKey,
  type PagePreviewFontFace,
  type PagePreviewFontTuple,
  type PagePreviewWorkerReply,
  type PagePreviewWorkerRequest,
} from './pagePreviewProtocol';

/** The origin the replica applies the editor's updates under. */
const EDITOR_UPDATE = Symbol('page-preview-editor-update');

export type PagePreviewPost = (
  message: PagePreviewWorkerReply,
  transfer?: Transferable[],
) => void;

export interface PagePreviewWorkerRuntimeDependencies {
  /** Whether this thread can render at all: a WebGL2 `OffscreenCanvas`. */
  canRender?: () => boolean;
  createCanvas?: () => OffscreenCanvas;
}

/**
 * The page preview worker's state: a replica of the editor's document, the
 * faces and images the editor answered with, and one leased render host.
 *
 * Messages run one at a time in arrival order, so an update the editor sent
 * after a bake lands after that bake's pictures; answers to the worker's own
 * questions (`font`, `image`) are taken at once, since a bake waits on them.
 */
export function createPagePreviewWorkerRuntime(
  post: PagePreviewPost,
  dependencies: PagePreviewWorkerRuntimeDependencies = {},
): { receive(message: PagePreviewWorkerRequest): Promise<void> } {
  const canRender = dependencies.canRender ?? offscreenWebgl2Available;
  const createCanvas =
    dependencies.createCanvas ??
    (() =>
      new OffscreenCanvas(
        PAGE_PREVIEW_FRAMING.width,
        PAGE_PREVIEW_FRAMING.height,
      ));
  let doc: WorkspaceDoc | null = null;
  let lease: PreviewHostLease | null = null;
  let bundled: readonly PagePreviewFontFace[] = [];
  const fontScope = createCacheScope();
  // Worker-owned physical faces, capped by the current page's used tuples.
  // Every bake rechecks residency; digests suppress only duplicate transfers.
  const answeredFaces = fontScope.map<string, readonly PagePreviewFontFace[]>();
  const pending = new Map<number, (answer: unknown) => void>();
  let nextRequestId = 1;
  let chain: Promise<void> = Promise.resolve();
  const controller = new AbortController();

  const ask = <T>(
    message: (requestId: number) => PagePreviewWorkerReply,
  ): Promise<T> => {
    const requestId = nextRequestId++;
    return new Promise<T>((resolve) => {
      pending.set(requestId, resolve as (answer: unknown) => void);
      post(message(requestId));
    });
  };

  const fonts: PreviewFontSource = {
    async ensureResident(page) {
      const wanted: PagePreviewFontTuple[] = [];
      for (const usage of scanDocFontUsages(page.sceneGraph)) {
        const key = fontTupleKey(usage.family, usage.weight, usage.italic);
        if (facesOf(bundled, key).length) continue;
        wanted.push({
          family: usage.family,
          weight: usage.weight,
          italic: usage.italic,
          text: String.fromCodePoint(...usage.codepoints),
        });
      }
      const wantedKeys = new Set(
        wanted.map((usage) =>
          fontTupleKey(usage.family, usage.weight, usage.italic),
        ),
      );
      for (const key of answeredFaces.keys())
        if (!wantedKeys.has(key)) answeredFaces.delete(key);
      if (wanted.length === 0) return;
      const generation = fontScope.capture();
      const faces = await ask<readonly PagePreviewFontFace[]>((requestId) => ({
        type: 'needFonts',
        requestId,
        tuples: wanted,
        knownFonts: [...answeredFaces.values()].flatMap((faces) =>
          faces.map(pagePreviewFontFaceKey),
        ),
      }));
      if (!fontScope.isCurrent(generation)) return;
      for (const tuple of wanted) {
        const key = fontTupleKey(tuple.family, tuple.weight, tuple.italic);
        const merged = new Map(
          (answeredFaces.get(key) ?? []).map((face) => [face.subsetTag, face]),
        );
        for (const face of facesOf(faces, key))
          merged.set(face.subsetTag, face);
        answeredFaces.set(key, [...merged.values()]);
      }
    },
    findAll(family, weight, italic) {
      const key = fontTupleKey(family, weight, italic);
      const faces = answeredFaces.get(key);
      return (faces?.length ? faces : facesOf(bundled, key)).map((face) => ({
        bytes: face.bytes,
        ...(face.subsetTag === undefined ? {} : { subsetTag: face.subsetTag }),
      }));
    },
    findFallbacks() {
      return bundled
        .filter((face) => face.isFallback)
        .map(
          (face): PreviewFontResource => ({
            family: face.family,
            weight: face.weight,
            italic: face.italic,
            bytes: face.bytes,
            ...(face.subsetTag === undefined
              ? {}
              : { subsetTag: face.subsetTag }),
            isFallback: true,
          }),
        );
    },
  };
  const renderDependencies = pagePreviewRenderDependencies(fonts);

  const init = async (
    message: Extract<PagePreviewWorkerRequest, { type: 'init' }>,
  ): Promise<void> => {
    bundled = message.bundledFonts;
    const wasm = message.wasm;
    doc = await WorkspaceDoc.createEphemeralFromSnapshot(message.snapshot, {
      imageStore: {
        peek: () => null,
        load: (key) =>
          ask<Uint8Array | null>((requestId) => ({
            type: 'needImage',
            requestId,
            key,
          })),
        put: () => {
          throw new Error('Page preview resources are read-only.');
        },
      },
    });
    const webgl2 = canRender();
    if (webgl2) {
      lease = createPreviewHostLease(
        {
          createCanvas,
          loadRenderCore: (canvas) =>
            createPreviewRenderCoreHost(canvas, createRenderCore, {
              wasmBinary: wasm,
            }),
        },
        PAGE_PREVIEW_FRAMING,
      );
    }
    post({ type: 'ready', webgl2 });
  };

  const bake = async (
    message: Extract<PagePreviewWorkerRequest, { type: 'bake' }>,
  ): Promise<void> => {
    const document = doc;
    if (!document || !lease) return;
    const fingerprints = workspacePageFingerprints(document, message.pageIds);
    for (const pageId of message.pageIds) {
      const fingerprint = fingerprints.get(pageId);
      const page = document.getPage(pageId);
      // A page removed since the editor asked has nothing to show.
      if (fingerprint === undefined || !page) continue;
      // An empty page shows "Empty page", not a picture of its background.
      if (getPrimaryContent(page.sceneGraph) === null) {
        post({ type: 'empty', pageId, fingerprint });
        continue;
      }
      if (message.known[pageId] === fingerprint) {
        post({ type: 'unchanged', pageId, fingerprint });
        continue;
      }
      try {
        const result = await renderPreviewPage({
          document,
          page,
          framing: PAGE_PREVIEW_FRAMING,
          background: pagePreviewBackground(page),
          dependencies: renderDependencies,
          hostLease: lease,
          signal: controller.signal,
        });
        // A copy of its own, so transferring it can never detach a buffer
        // the export still shares.
        const jpeg = result.bytes.slice();
        post(
          {
            type: 'baked',
            pageId,
            fingerprint,
            incomplete: result.incomplete ?? false,
            jpeg,
          },
          [jpeg.buffer],
        );
      } catch (error) {
        post({
          type: 'failed',
          pageId,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  };

  const dispose = async (): Promise<void> => {
    controller.abort(new Error('Page preview worker is disposed.'));
    fontScope.dispose();
    bundled = [];
    lease?.destroy();
    lease = null;
    const document = doc;
    doc = null;
    await document?.destroy();
  };

  const handle = async (message: PagePreviewWorkerRequest): Promise<void> => {
    switch (message.type) {
      case 'init':
        return init(message);
      case 'update':
        if (doc) {
          const ydoc = doc.ydoc;
          Y.transact(
            ydoc,
            () => {
              for (const update of message.updates)
                Y.applyUpdate(ydoc, update, EDITOR_UPDATE);
            },
            EDITOR_UPDATE,
          );
        }
        return;
      case 'bake':
        return bake(message);
      case 'dispose':
        return dispose();
      case 'font':
      case 'image':
        return;
    }
  };

  return {
    receive(message) {
      if (message.type === 'font' || message.type === 'image') {
        const resolve = pending.get(message.requestId);
        pending.delete(message.requestId);
        resolve?.(message.type === 'font' ? message.faces : message.bytes);
        return Promise.resolve();
      }
      chain = chain.then(
        () => handle(message),
        () => handle(message),
      );
      return chain.catch((error: unknown) => {
        console.error('[page-preview-worker]', error);
      });
    },
  };
}

function facesOf(
  faces: readonly PagePreviewFontFace[],
  key: string,
): PagePreviewFontFace[] {
  return faces.filter(
    (face) => fontTupleKey(face.family, face.weight, face.italic) === key,
  );
}

function offscreenWebgl2Available(): boolean {
  if (typeof OffscreenCanvas !== 'function') return false;
  try {
    const context = new OffscreenCanvas(1, 1).getContext(
      'webgl2',
      WORKSPACE_PREVIEW_WEBGL_ATTRIBUTES,
    ) as WebGL2RenderingContext | null;
    if (!context) return false;
    context.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}
