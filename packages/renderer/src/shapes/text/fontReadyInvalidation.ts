import type * as Y from 'yjs';
import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_WEIGHT,
  DEFAULT_ITALIC,
  fontTupleKey,
  scanTextNodeFontUsages,
  textBodyRevision,
  type UsedFont,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  resolveInstanceTree,
  type ComponentIndexReader,
  type InstancePropertyOverride,
  type SceneGraphLike,
} from '@repo/engine/scene';
import {
  getTextFallbackRegistered,
  isCodepointCoveredByCmap,
} from './harfbuzzjs/fontRegistry';
import { resolveFallbackFont } from './fonts/resolveFallbackFont';

export type ReadyFont = UsedFont & {
  readonly unicodeRanges?: readonly (readonly [number, number])[];
};

interface TextFace extends UsedFont {
  readonly key: string;
  readonly codepoints: readonly number[];
}

/**
 * The faces a text body names, read once per state of the body.
 *
 * Owner: the body (weak key, released with it). Validity: `textBodyRevision`,
 * which moves with every change of the body. Capacity: the live bodies.
 */
const facesByBody = new WeakMap<
  Y.XmlFragment,
  { readonly revision: number; readonly faces: readonly TextFace[] }
>();

function textFaces(node: BaseNode): readonly TextFace[] {
  const body = node.components.text?.doc;
  if (!body) return [];
  const revision = textBodyRevision(body);
  const known = facesByBody.get(body);
  if (known?.revision === revision) return known.faces;
  const faces = scanTextNodeFontUsages(node).map((used) => ({
    ...used,
    key: fontTupleKey(used.family, used.weight, used.italic),
  }));
  facesByBody.set(body, { revision, faces });
  return faces;
}

const DEFAULT_FACE = fontTupleKey(
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_WEIGHT,
  DEFAULT_ITALIC,
);

const readyKeyOf = (ready: ReadyFont): string =>
  fontTupleKey(ready.family, ready.weight, ready.italic);

/** Whether the ready face can also draw text that names another one. */
function isTextFallback(ready: ReadyFont): boolean {
  const fallback = getTextFallbackRegistered(ready.weight, ready.italic);
  return fallback !== null && readyKeyOf(fallback) === readyKeyOf(ready);
}

function faceCovers(ready: ReadyFont, codepoint: number): boolean {
  return (
    ready.unicodeRanges === undefined ||
    ready.unicodeRanges.some(
      ([start, end]) => codepoint >= start && codepoint <= end,
    )
  );
}

/** Whether one actual text payload depends on this exact ready face. */
export function textNodeUsesFont(
  node: BaseNode,
  ready: ReadyFont,
  fallback = isTextFallback(ready),
): boolean {
  const readyKey = readyKeyOf(ready);
  return textFaces(node).some((used) => {
    if (used.key === readyKey)
      return used.codepoints.some((codepoint) => faceCovers(ready, codepoint));
    return (
      fallback &&
      used.codepoints.some((codepoint) => {
        if (
          !faceCovers(ready, codepoint) ||
          isCodepointCoveredByCmap(
            used.family,
            used.weight,
            used.italic,
            codepoint,
          ) !== false
        )
          return false;
        const drawn = resolveFallbackFont(codepoint, used.weight, used.italic);
        return drawn !== null && readyKeyOf(drawn) === readyKey;
      })
    );
  });
}

interface FontResolution {
  readonly pageId: string;
  readonly components: ComponentIndexReader;
}

/** Overrides that leave every text's face and every layer's source alone. */
function keepsFaces({ property }: InstancePropertyOverride): boolean {
  if (property.kind === 'text-field')
    return property.field !== 'fontFamily' && property.field !== 'fontWeight';
  return !(
    property.kind === 'component-field' &&
    (property.component === 'instance' ||
      property.component === 'componentPropertyRefs')
  );
}

/**
 * Whether some layer of `instance` can name the ready face, answered from the
 * texts of the set it draws, in any variant, without laying the instance out.
 * An instance that changes a face or a source itself is left to the resolver.
 */
function instanceCanNameFace(
  instance: BaseNode,
  readyKey: string,
  { pageId, components }: FontResolution,
  sets: Map<string, boolean>,
): boolean {
  const { instance: source, instanceOverrides } = instance.components;
  if (!source || !(instanceOverrides?.properties ?? []).every(keepsFaces))
    return true;
  const set = components.resolveComponentSet({
    pageId,
    nodeId: source.componentSetId,
  });
  if (!set) return true;
  const key = JSON.stringify([set.address.pageId, set.address.nodeId]);
  const known = sets.get(key);
  if (known !== undefined) return known;
  // A set met again inside itself is left to the resolver.
  sets.set(key, true);
  const within = { pageId: set.address.pageId, components };
  const names = set.scene
    .getDescendants(set.address.nodeId)
    .some((node) =>
      node.components.instance
        ? node.components.componentPropertyRefs?.mainComponent !== undefined ||
          instanceCanNameFace(node, readyKey, within, sets)
        : textFaces(node).some((face) => face.key === readyKey),
    );
  sets.set(key, names);
  return names;
}

/** Active-scene seeds, including effective text inside resolved instances. */
export function textNodeIdsUsingFont(
  graph: SceneGraphLike,
  ready: ReadyFont,
  resolution?: FontResolution,
): string[] {
  const result: string[] = [];
  const fallback = isTextFallback(ready);
  const readyKey = readyKeyOf(ready);
  // An empty text names no face, and one filled in an instance takes the default.
  const drawsUnnamed = fallback || readyKey === DEFAULT_FACE;
  const sets = new Map<string, boolean>();
  for (const node of graph.getAllNodes().values()) {
    if (textNodeUsesFont(node, ready, fallback)) {
      result.push(node.id);
    } else if (
      node.components.instance &&
      resolution &&
      (drawsUnnamed || instanceCanNameFace(node, readyKey, resolution, sets))
    ) {
      const tree = resolveInstanceTree({
        ...resolution,
        graph,
        instanceId: node.id,
      });
      if (
        tree?.layers.some((layer) =>
          textNodeUsesFont(layer.node, ready, fallback),
        )
      )
        result.push(node.id);
    }
  }
  return result;
}
