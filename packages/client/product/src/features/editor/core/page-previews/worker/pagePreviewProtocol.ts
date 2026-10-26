import { fontTupleKey } from '@repo/engine/nodes';
import type { WorkspaceDocumentSnapshot } from '@repo/workspace';

/**
 * The messages between the editor and the page preview worker. Every value is
 * structured-clone data: the worker holds a replica of the open document and
 * owns everything heavy — fingerprints, layout, rendering, JPEG encoding — while
 * the editor only forwards updates and answers for resources it alone has.
 */

/** A font face the worker may register for a `(family, weight, italic)` tuple. */
export interface PagePreviewFontFace {
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly bytes: Uint8Array;
  readonly hash: string;
  readonly subsetTag?: string;
  readonly isFallback?: boolean;
}

/** One tuple a page's text uses, with the characters it draws in it. */
export interface PagePreviewFontTuple {
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly text: string;
}

export type PagePreviewWorkerRequest =
  | {
      readonly type: 'init';
      /** render-core's wasm, fetched by the editor: the worker fetches nothing. */
      readonly wasm: ArrayBuffer;
      /** The faces the editor ships with — the fallback every tuple can lean on. */
      readonly bundledFonts: readonly PagePreviewFontFace[];
      readonly snapshot: WorkspaceDocumentSnapshot;
    }
  /** The editor's Yjs updates since the last message, in order. */
  | { readonly type: 'update'; readonly updates: readonly Uint8Array[] }
  | {
      readonly type: 'bake';
      readonly pageIds: readonly string[];
      /** The stored fingerprint per page; a page left out has none. */
      readonly known: Readonly<Record<string, string>>;
    }
  | {
      readonly type: 'font';
      readonly requestId: number;
      readonly faces: readonly PagePreviewFontFace[];
    }
  | {
      readonly type: 'image';
      readonly requestId: number;
      readonly bytes: Uint8Array | null;
    }
  | { readonly type: 'dispose' };

export type PagePreviewWorkerReply =
  /** The worker's module has run; nothing posted before this is guaranteed to arrive. */
  | { readonly type: 'started' }
  | { readonly type: 'ready'; readonly webgl2: boolean }
  | {
      readonly type: 'needFonts';
      readonly requestId: number;
      readonly tuples: readonly PagePreviewFontTuple[];
      /** Physical faces already held by this worker; only missing bodies move. */
      readonly knownFonts?: readonly string[];
    }
  | {
      readonly type: 'needImage';
      readonly requestId: number;
      readonly key: string;
    }
  | {
      readonly type: 'baked';
      readonly pageId: string;
      readonly fingerprint: string;
      readonly incomplete: boolean;
      readonly jpeg: Uint8Array;
    }
  | {
      readonly type: 'unchanged';
      readonly pageId: string;
      readonly fingerprint: string;
    }
  /** The page has nothing to show: its stored picture, if any, is dropped. */
  | {
      readonly type: 'empty';
      readonly pageId: string;
      readonly fingerprint: string;
    }
  | {
      readonly type: 'failed';
      readonly pageId: string;
      readonly message: string;
    };

/** The part of `Worker` the editor side uses, so tests can stand in for it. */
export interface PagePreviewWorkerLike {
  onmessage: ((event: MessageEvent<PagePreviewWorkerReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(
    message: PagePreviewWorkerRequest,
    options?: { transfer?: Transferable[] },
  ): void;
  terminate(): void;
}

/** One physical face within a logical tuple, versioned by its registry digest. */
export function pagePreviewFontFaceKey(
  face: Pick<
    PagePreviewFontFace,
    'family' | 'weight' | 'italic' | 'subsetTag' | 'hash'
  >,
): string {
  return JSON.stringify([
    fontTupleKey(face.family, face.weight, face.italic),
    face.subsetTag ?? null,
    face.hash,
  ]);
}
