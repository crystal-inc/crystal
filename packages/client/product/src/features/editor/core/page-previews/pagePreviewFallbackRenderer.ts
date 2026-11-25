import {
  WorkspaceDoc,
  type WorkspaceDocumentSnapshot,
  type WorkspaceDocOptions,
} from '@repo/workspace';
import { loadEditorRenderCoreForPreview } from '@/features/editor/core/render-core/previewRenderCoreAdapter';
import { editorPreviewFontSource } from '@/features/workspace-preview/generation/previewFontSource';
import {
  createPreviewHostLease,
  type PreviewHostLeaseDependencies,
} from '@/features/workspace-preview/generation/PreviewHostLease';
import {
  renderPreviewPage,
  type PreviewClone,
  type RenderPreviewPageOptions,
} from '@/features/workspace-preview/generation/renderWorkspacePreviewJob';
import type { PreviewRenderResult } from '@/features/workspace-preview/generation/types';
import type { WorkspaceDocumentImageReader } from '@/features/workspace-runtime/workspaceDocumentReferences';
import {
  PAGE_PREVIEW_FRAMING,
  pagePreviewRenderDependencies,
} from './pagePreviewRendering';

/** One page of an opened copy, on `background`; a JPEG unless asked for a PNG. */
export interface PagePreviewPageRequest {
  readonly pageId: string;
  readonly background: string;
  readonly format?: 'jpg' | 'png';
}

/**
 * A throwaway copy of the document, rebuilt once from a snapshot, that every
 * page of one pass renders from. Rebuilding is the dominant cost of a page
 * picture on this thread (a second on a 12k-node file), so it is paid once per
 * pass rather than once per page.
 */
export interface PagePreviewFallbackDocument {
  render(
    request: PagePreviewPageRequest,
  ): Promise<PreviewRenderResult<'image/jpeg' | 'image/png'>>;
  /** Destroys the copy. The renderer stays usable. */
  close(): Promise<void>;
}

/** Page pictures rendered on the editor's thread, for a host whose workers cannot. */
export interface PagePreviewFallbackRenderer {
  open(
    snapshot: WorkspaceDocumentSnapshot,
    imageReader: WorkspaceDocumentImageReader,
  ): Promise<PagePreviewFallbackDocument>;
  destroy(): Promise<void>;
}

export interface PagePreviewFallbackRendererDependencies
  extends PreviewHostLeaseDependencies {
  createEphemeralFromSnapshot(
    snapshot: WorkspaceDocumentSnapshot,
    options?: Pick<WorkspaceDocOptions, 'imageStore'>,
  ): Promise<PreviewClone>;
  render: RenderPreviewPageOptions['dependencies'];
}

/**
 * The page-card renderer on this thread: the file-card host lease with a page
 * preview's framing, size and resources. Everything it does blocks the editor
 * — rebuilding the copy, measuring and serializing the page, the export — so
 * the baker calls it only while the editor is hidden; see `localPagePreviewBaker`.
 */
export function createPagePreviewFallbackRenderer(
  dependencies: PagePreviewFallbackRendererDependencies = browserDependencies(),
): PagePreviewFallbackRenderer {
  const lease = createPreviewHostLease(dependencies, PAGE_PREVIEW_FRAMING);
  const controller = new AbortController();
  const open = new Set<PagePreviewFallbackDocument>();

  return {
    async open(snapshot, imageReader) {
      controller.signal.throwIfAborted();
      const clone = await dependencies.createEphemeralFromSnapshot(snapshot, {
        imageStore: {
          peek: () => null,
          load: imageReader,
          put: () => {
            throw new Error('Page preview resources are read-only.');
          },
        },
      });
      if (controller.signal.aborted) {
        await clone.destroy();
        controller.signal.throwIfAborted();
      }
      let rendering: Promise<unknown> = Promise.resolve();
      let closed: Promise<void> | null = null;
      const document: PagePreviewFallbackDocument = {
        render({ pageId, background, format }) {
          if (closed) return Promise.reject(new Error('The copy is closed.'));
          const page = clone.getPages().find((value) => value.id === pageId);
          if (!page)
            return Promise.reject(new Error('The copy has no such page.'));
          const result = rendering.then(() =>
            renderPreviewPage({
              document: clone as WorkspaceDoc,
              page,
              framing: PAGE_PREVIEW_FRAMING,
              background,
              format,
              dependencies: dependencies.render,
              hostLease: lease,
              signal: controller.signal,
            }),
          );
          rendering = result.catch(() => undefined);
          return result;
        },
        close() {
          closed ??= rendering.then(async () => {
            open.delete(document);
            await clone.destroy();
          });
          return closed;
        },
      };
      open.add(document);
      return document;
    },
    async destroy() {
      controller.abort(new Error('Page preview renderer is destroyed.'));
      await Promise.all([...open].map((document) => document.close()));
      lease.destroy();
    },
  };
}

function browserDependencies(): PagePreviewFallbackRendererDependencies {
  return {
    createCanvas: () => document.createElement('canvas'),
    loadRenderCore: loadEditorRenderCoreForPreview,
    createEphemeralFromSnapshot: WorkspaceDoc.createEphemeralFromSnapshot,
    render: pagePreviewRenderDependencies(editorPreviewFontSource),
  };
}
