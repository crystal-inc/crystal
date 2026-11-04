import {
  getAllRegistered,
  isBundledFont,
  isCodepointCovered,
  onFontRegistered,
} from '@repo/renderer';
import type { CandidateResourceDigestV1 } from '@repo/engine/serialization';
import {
  fontTupleKey,
  scanDocFontUsages,
  type UsedFontUsage,
} from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';

export interface PreviewFontPage {
  readonly sceneGraph: Pick<SceneGraphLike, 'getAllNodes'>;
}
import type { PreviewFontResource } from './types';
import {
  ensureFontsResident,
  getSharedFontLoader,
} from '@/features/editor/core/fonts/bootstrapWebFonts';

/**
 * Where a preview bake gets its font bytes.
 *
 * One port with two operations rather than a bag of injectable lookups: making
 * a document's fonts resident is one act, and reading the bytes back is
 * another. A host that renders previews differently supplies its own.
 */
export interface PreviewFontSource {
  /** Best effort — a face that cannot be loaded falls back to a bundled one. */
  ensureResident(
    page: PreviewFontPage,
    options?: Readonly<{ signal: AbortSignal }>,
  ): Promise<void>;
  /** Every resident physical face for one logical tuple. */
  findAll(
    family: string,
    weight: number,
    italic: boolean,
  ): readonly PreviewFontFace[];
  /** The physical faces of the single source-marked text fallback family. */
  findFallbacks?(): readonly PreviewFontResource[];
}

interface PreviewFontFace {
  bytes: Uint8Array;
  subsetTag?: string;
}

/**
 * The browser source, backed by the SAME residency operation the editor uses.
 *
 * Reimplementing it here would skip the IndexedDB font cache — a preview would
 * re-fetch faces already on disk — which is exactly what a second copy of a
 * loading strategy costs.
 */
type EditorPreviewFontSource = PreviewFontSource & {
  /**
   * `ensureResident` for usages already scanned elsewhere — a page preview
   * worker scans its own replica and asks only for what its text draws.
   */
  ensureUsagesResident(
    usages: readonly UsedFontUsage[],
    options?: Readonly<{ signal: AbortSignal }>,
  ): Promise<void>;
  /** Exact resident body identified by its authoritative transport digest. */
  findByDigest(digest: CandidateResourceDigestV1): Readonly<{
    digest: CandidateResourceDigestV1;
    buffer: ArrayBuffer;
  }> | null;
  findCanonicalDigest(
    family: string,
    weight: number,
    italic: boolean,
  ): CandidateResourceDigestV1 | null;
  subscribeCanonicalRegistrations(
    listener: (
      entry: Readonly<{
        family: string;
        weight: number;
        italic: boolean;
        digest: CandidateResourceDigestV1;
      }>,
    ) => void,
  ): () => void;
};

export const editorPreviewFontSource: EditorPreviewFontSource = {
  ensureResident(page, options) {
    // One scan of the cloned page's text answers both waits; the clone does
    // not change in between.
    return editorPreviewFontSource.ensureUsagesResident(
      scanDocFontUsages(page.sceneGraph),
      options,
    );
  },
  async ensureUsagesResident(usages, options) {
    const signal = options?.signal;
    const aborted = () => new Error('Preview font residency was aborted');
    const wait = <T>(work: Promise<T>): Promise<T> => {
      if (signal === undefined) return work;
      if (signal.aborted) return Promise.reject(aborted());
      return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (callback: () => void) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', onAbort);
          callback();
        };
        const onAbort = () => finish(() => reject(aborted()));
        signal.addEventListener('abort', onAbort, { once: true });
        void work.then(
          (value) => finish(() => resolve(value)),
          (error: unknown) => finish(() => reject(error)),
        );
      });
    };
    const loader = getSharedFontLoader();
    await wait(ensureFontsResident(usages, loader));

    // The canonical/eager face is not enough for scripts hosted in deferred
    // Fontsource subsets. Preview baking has no live editor observer of its
    // own, so wait for every missing subset the cloned page actually uses.
    const loads: Promise<void>[] = [];
    for (const font of usages) {
      if (isBundledFont(font.family, font.weight, font.italic)) continue;
      for (const codepoint of font.codepoints) {
        if (
          isCodepointCovered(font.family, font.weight, font.italic, codepoint)
        ) {
          continue;
        }
        loads.push(
          loader
            .ensureSubsetForCodepoint(
              font.family,
              font.weight,
              font.italic,
              codepoint,
            )
            .catch((error) => {
              console.warn(
                `[workspacePreview] subset load failed for ${font.family} ${font.weight}${font.italic ? ' italic' : ''} U+${codepoint.toString(16).toUpperCase()}`,
                error,
              );
            }),
        );
      }
    }
    await wait(Promise.all(loads));
  },
  findAll(family, weight, italic) {
    const key = fontTupleKey(family, weight, italic);
    return getAllRegistered()
      .filter(
        (font) => fontTupleKey(font.family, font.weight, font.italic) === key,
      )
      .map((font) => ({
        bytes: new Uint8Array(font.buffer.slice(0)),
        ...(font.subsetTag === undefined ? {} : { subsetTag: font.subsetTag }),
      }))
      .sort((left, right) =>
        (left.subsetTag ?? '').localeCompare(right.subsetTag ?? ''),
      );
  },
  findFallbacks() {
    return getAllRegistered()
      .filter((font) => font.isFallback)
      .map((font) => ({
        family: font.family,
        weight: font.weight,
        italic: font.italic,
        bytes: new Uint8Array(font.buffer.slice(0)),
        ...(font.subsetTag === undefined ? {} : { subsetTag: font.subsetTag }),
        isFallback: true,
      }));
  },
  findByDigest(digest) {
    const font = getAllRegistered().find(
      (candidate) => `sha256:${candidate.hash}` === digest,
    );
    return font === undefined ? null : { digest, buffer: font.buffer };
  },
  findCanonicalDigest(family, weight, italic) {
    const key = fontTupleKey(family, weight, italic);
    const font = getAllRegistered().find(
      (candidate) =>
        candidate.subsetTag === undefined &&
        fontTupleKey(candidate.family, candidate.weight, candidate.italic) ===
          key,
    );
    return font === undefined
      ? null
      : (`sha256:${font.hash}` as CandidateResourceDigestV1);
  },
  subscribeCanonicalRegistrations(listener) {
    return onFontRegistered((font) => {
      if (font.subsetTag !== undefined) return;
      listener({
        family: font.family,
        weight: font.weight,
        italic: font.italic,
        digest: `sha256:${font.hash}` as CandidateResourceDigestV1,
      });
    });
  },
};
