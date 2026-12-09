/**
 * Stage every image NODE's inline data-URL into a content-addressed asset store —
 * the shared asset-staging pass both bulk importers (figma + web) run before the
 * IR leaves their converter.
 *
 * Each importer produces engine `BaseNode[]` whose image nodes carry an inline
 * `ImageComponent.src` data-URL. This pass lowers those data-URLs into bytes,
 * content-hashes them with `computeImageHash` (the SAME digest the doc image
 * registry's other callers use), and returns the `hash → bytes` store plus the
 * `nodeId → hash` map. Byte-identical images collapse to ONE asset entry (the
 * `Map` keys on the hash), so dedup is free.
 *
 * Failures are REPORTED, never thrown and never silently swallowed here: a node
 * whose `src` isn't a `data:` URL, or whose data-URL can't be decoded, is
 * surfaced as a typed `StageImageFailure` so each caller can decide how loud to
 * be (web-import maps them to node-located `ImportWarning`s; figma-import
 * reproduces its historical silent skip by ignoring them). A node with no
 * `image.src` at all is skipped silently (not a failure — most nodes aren't
 * images).
 */
import type { BaseNode } from '../nodes/types';
import { computeImageHash, decodeDataUrl } from '@repo/shared';

/** A staging failure for one image node, tagged by cause. */
export type StageImageFailure =
  | {
      readonly kind: 'non-data-url';
      readonly nodeId: string;
      readonly name: string;
      /** URL scheme that was found (e.g. `blob`, `http`), or `unknown`. */
      readonly scheme: string;
    }
  | {
      readonly kind: 'decode-failed';
      readonly nodeId: string;
      readonly name: string;
      /** The decoder's human-readable reason (never throws). */
      readonly reason: string;
    };

/** The staged asset store + per-node hash map + any per-node failures. */
export interface StageImageResult {
  /** `nodeId → asset hash` for each successfully staged image node. */
  readonly imageNodeAssets: Map<string, string>;
  /** `hash → bytes`; byte-identical images collapse to one entry. */
  readonly assets: Map<string, Uint8Array>;
  /** Per-node staging failures, in node order. */
  readonly failures: StageImageFailure[];
}

export function stageImageNodeAssets(
  nodes: readonly BaseNode[],
): StageImageResult {
  const imageNodeAssets = new Map<string, string>();
  const assets = new Map<string, Uint8Array>();
  const failures: StageImageFailure[] = [];

  for (const node of nodes) {
    const src = node.components.image?.src;
    if (!src) continue; // not an image node — skip silently
    const hash = stageImageSource(src, node, assets, failures);
    if (hash !== null) imageNodeAssets.set(node.id, hash);
  }

  return { imageNodeAssets, assets, failures };
}

/** The single decoding/hash boundary for imported inline image sources. */
export function stageImageSource(
  src: string,
  node: Pick<BaseNode, 'id' | 'name'>,
  assets: Map<string, Uint8Array>,
  failures: StageImageFailure[],
): string | null {
  if (!src.startsWith('data:')) {
    const scheme = src.slice(0, src.indexOf(':')) || 'unknown';
    failures.push({
      kind: 'non-data-url',
      nodeId: node.id,
      name: node.name,
      scheme,
    });
    return null;
  }
  const decoded = decodeDataUrl(src);
  if (!decoded.ok) {
    failures.push({
      kind: 'decode-failed',
      nodeId: node.id,
      name: node.name,
      reason: decoded.reason,
    });
    return null;
  }
  const hash = computeImageHash(decoded.bytes);
  assets.set(hash, decoded.bytes);
  return hash;
}
