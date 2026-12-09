import { visitSceneHierarchy } from '@repo/engine/scene';
import {
  fontTupleKey,
  hasComponent,
  scanTextNodeFonts,
  type BaseNode,
} from '@repo/engine/nodes';
import { serializeTokenStore } from '@repo/engine/tokens';
import { canonicalJsonStringify, sha256 } from '@repo/shared';
import {
  PAGE_PREVIEW_PRESET,
  pagePreviewBackground,
  type PageCanvasBackground,
  type WorkspaceDoc,
  type WorkspaceScenePage,
  type WorkspaceSceneView,
} from '@repo/workspace';
import { canonicalString } from '../model/canonical';
import type { CrystalAttrValue, CrystalNode } from '../model/types';
import { canonicalProgramDefinition, nodeProgramIds } from '../model/programs';
import { crystalNodeFromBaseNode } from '../scene/nodeConversion';

/**
 * The version of what a page preview is a picture OF. Folded into every
 * fingerprint, so bumping it re-renders every stored preview once — the lever
 * for a change to the preset, the framing or to what this module hashes.
 */
export const PAGE_PREVIEW_VERSION = 1;

/**
 * The workspace surface a fingerprint reads — nothing that a view or a peer owns.
 *
 * `programs` is optional only so callers that predate program definitions still
 * compile. A caller MUST pass it for a program edit to move the fingerprint: without
 * it every program a page uses is digested as {@link PROGRAMS_UNAVAILABLE} — the page
 * still differs from one that uses no program, but editing the definition changes
 * nothing, so its preview would not follow.
 */
export type PageFingerprintWorkspace = WorkspaceSceneView<
  WorkspaceScenePage & {
    readonly canvasBackground: PageCanvasBackground | null;
  }
> &
  Pick<WorkspaceDoc, 'tokenStore' | 'getFonts'> &
  Partial<Pick<WorkspaceDoc, 'programs'>>;

/** A used program's digest when the caller passed no `programs` registry. */
export const PROGRAMS_UNAVAILABLE = 'unavailable';

/** What one node contributes to a fingerprint. */
interface NodeReading {
  /** Digest of the node's printed form (`{ id, type, parentId, attrs, text }`). */
  readonly digest: string;
  readonly candidates: readonly string[];
  readonly usesTokens: boolean;
  readonly fontKeys: readonly string[];
  /** The programs its fills, strokes, effects and text paints use. */
  readonly programIds: readonly string[];
}

type FingerprintGraph = NonNullable<
  ReturnType<PageFingerprintWorkspace['getPage']>
>['sceneGraph'];

/**
 * Each node's reading, memoised per immutable scene-graph node value.
 *
 * Owner and validity: the graph hands out a new `BaseNode` whenever any of the
 * node's components change and the same object while it does not, so the
 * printed form is a function of that object — except a text node's body, which
 * is edited in place and therefore keyed by its body revision as well. The weak
 * key releases a reading with its node (cache-lifecycle: owner-keyed weak cache).
 * It used to be keyed by the projected `CrystalNode`, which every call built
 * afresh, so nothing was ever reused and each call re-printed every node.
 */
const nodeReadings = new WeakMap<
  BaseNode,
  { readonly textRevision: unknown; readonly reading: NodeReading }
>();

function readNode(graph: FingerprintGraph, base: BaseNode): NodeReading {
  const textRevision =
    base.type === 'text' ? graph.getTextBodyRevision(base.id) : null;
  const cached = nodeReadings.get(base);
  if (cached && cached.textRevision === textRevision) return cached.reading;
  const node = crystalNodeFromBaseNode(base, '');
  const { attrs } = node;
  const candidates: string[] = [];
  if (attrs.ofSet !== undefined || attrs.of !== undefined) {
    collectStrings(attrs.ofSet, candidates);
    collectStrings(attrs.of, candidates);
    collectStrings(attrs.overrides, candidates);
    collectStrings(attrs.props, candidates);
  }
  const reading: NodeReading = {
    digest: nodeDigest(node),
    candidates,
    usesTokens:
      attrs.bind !== undefined ||
      attrs.themes !== undefined ||
      overridesBindToken(attrs.overrides) ||
      textBindsToken(node.text),
    fontKeys:
      node.text === null
        ? []
        : scanTextNodeFonts(base).map((font) =>
            fontTupleKey(font.family, font.weight, font.italic),
          ),
    programIds: [...nodeProgramIds(node)],
  };
  nodeReadings.set(base, { textRevision, reading });
  return reading;
}

function nodeDigest(node: CrystalNode): string {
  return sha256(
    canonicalString({
      id: node.id,
      type: node.type,
      parentId: node.parentId,
      attrs: node.attrs,
      text: node.text,
    }),
  );
}

/** What a subtree contributes to a fingerprint, beyond its own node digests. */
interface SubtreeReading {
  readonly digests: readonly string[];
  /** Ids an instance in it may render: its set, its variant, swap targets in its overrides and props. */
  readonly candidates: readonly string[];
  /** Any node binds a token (a Property source, a Theme override, a text mark's `tokenRef`). */
  readonly usesTokens: boolean;
  /** The `(family, weight, italic)` keys its text uses. */
  readonly fontKeys: ReadonlySet<string>;
  /** The programs its nodes use. */
  readonly programIds: ReadonlySet<string>;
}

/** A component set a page renders, addressed by the page that holds it. */
interface SetAddress {
  readonly pageId: string;
  readonly setId: string;
}

const setKey = (address: SetAddress): string =>
  `${address.pageId}\u0000${address.setId}`;

function collectStrings(
  value: CrystalAttrValue | undefined,
  into: string[],
): void {
  if (typeof value === 'string') into.push(value);
  else if (Array.isArray(value))
    for (const item of value) collectStrings(item, into);
  else if (value !== null && typeof value === 'object')
    for (const item of Object.values(value as Record<string, CrystalAttrValue>))
      collectStrings(item, into);
}

/**
 * An instance override that binds a token carries `valueSource` ownership
 * metadata beside its resolved value (`SerializedPropertyValue`), so the
 * rendered value follows the token even though the node's own `bind` is empty.
 * Component property values (`props`) are plain strings and booleans and carry
 * no source.
 */
function overridesBindToken(value: CrystalAttrValue | undefined): boolean {
  if (Array.isArray(value)) return value.some(overridesBindToken);
  if (value === null || typeof value !== 'object') return false;
  const record = value as Record<string, CrystalAttrValue>;
  if (record.valueSource !== undefined && record.valueSource !== null)
    return true;
  return Object.values(record).some(overridesBindToken);
}

/**
 * Strings that can name a node: non-empty, no whitespace, bounded. Ids come
 * from several minting schemes (generated, imported, UUIDs), so this only
 * spares the swap-target scan the override text and layer paths no graph holds.
 */
const NODE_ID_SHAPE = /^\S{1,256}$/;

function textBindsToken(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(textBindsToken);
  if (value === null || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  if (typeof record.tokenRef === 'string' && record.tokenRef.length > 0)
    return true;
  return Object.values(record).some(textBindsToken);
}

/**
 * One fingerprinting pass. Everything that is the same for every page of the
 * call — referenced-set readings, the token digest and the
 * registered fonts — is read once and shared; nothing outlives the call.
 */
class FingerprintRun {
  private readonly setReadings = new Map<string, SubtreeReading | null>();
  private tokenDigest: string | undefined;
  /** Per program id, read once per run (a call-local memo; nothing outlives the run). */
  private readonly programDigests = new Map<string, string | null>();
  private fonts:
    | readonly { readonly key: string; readonly digest: string }[]
    | undefined;
  private pageOrder: readonly string[] | undefined;

  private readonly workspace: PageFingerprintWorkspace;

  constructor(workspace: PageFingerprintWorkspace) {
    this.workspace = workspace;
  }

  fingerprint(pageId: string): string | null {
    const page = this.workspace.getPage(pageId);
    if (!page) return null;
    const own = this.readSubtree(pageId, null);
    if (!own) return null;

    let usesTokens = own.usesTokens;
    const fontKeys = new Set(own.fontKeys);
    const programIds = new Set(own.programIds);
    const sets = new Map<string, string>();
    const queue: { readonly id: string; readonly pageId: string }[] =
      own.candidates.map((id) => ({ id, pageId }));
    for (let i = 0; i < queue.length; i++) {
      const { id, pageId: from } = queue[i]!;
      const address = this.resolveSet(id, from);
      if (!address) continue;
      const key = setKey(address);
      if (sets.has(key)) continue;
      const reading = this.readSet(address);
      if (!reading) continue;
      sets.set(key, sha256(canonicalJsonStringify(reading.digests)));
      usesTokens ||= reading.usesTokens;
      for (const fontKey of reading.fontKeys) fontKeys.add(fontKey);
      for (const programId of reading.programIds) programIds.add(programId);
      for (const candidate of reading.candidates)
        queue.push({ id: candidate, pageId: address.pageId });
    }

    const payload: unknown[] = [
      PAGE_PREVIEW_VERSION,
      PAGE_PREVIEW_PRESET,
      pagePreviewBackground(page),
      own.digests,
      [...sets.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      usesTokens ? this.readTokenDigest() : null,
      fontKeys.size === 0
        ? []
        : this.readFonts()
            .filter((font) => fontKeys.has(font.key))
            .map((font) => font.digest),
    ];
    // Only a page that uses a program carries this entry, so every other page keeps the
    // fingerprint (and the stored preview) it had before programs existed.
    if (programIds.size > 0) payload.push(this.readPrograms(programIds));
    return `pf1:${sha256(canonicalJsonStringify(payload))}`;
  }

  /** The page's roots (`rootId === null`) or one subtree, in pre-order. */
  private readSubtree(
    pageId: string,
    rootId: string | null,
  ): SubtreeReading | null {
    const graph = this.workspace.getPage(pageId)?.sceneGraph;
    if (!graph) return null;
    const digests: string[] = [];
    const candidates: string[] = [];
    const fontKeys = new Set<string>();
    const programIds = new Set<string>();
    let usesTokens = false;
    const roots = rootId === null ? graph.getChildIds(null) : [rootId];
    if (rootId !== null && !graph.getNode(rootId)) return null;
    visitSceneHierarchy(roots, (id) => {
      const node = graph.getNode(id);
      if (!node) return;
      const reading = readNode(graph, node);
      digests.push(reading.digest);
      usesTokens ||= reading.usesTokens;
      for (const candidate of reading.candidates) candidates.push(candidate);
      for (const fontKey of reading.fontKeys) fontKeys.add(fontKey);
      for (const programId of reading.programIds) programIds.add(programId);
      return graph.getChildIds(node.id);
    });
    return { digests, candidates, usesTokens, fontKeys, programIds };
  }

  private readSet(address: SetAddress): SubtreeReading | null {
    const key = setKey(address);
    let reading = this.setReadings.get(key);
    if (reading === undefined) {
      reading = this.readSubtree(address.pageId, address.setId);
      this.setReadings.set(key, reading);
    }
    return reading;
  }

  /**
   * The component set an id names: the set itself, or the set holding a
   * variant. A Yjs document may repeat a node id across pages, so the page the
   * instance lives on is asked first, then every page in document order.
   */
  private resolveSet(id: string, fromPageId: string): SetAddress | null {
    if (!NODE_ID_SHAPE.test(id)) return null;
    this.pageOrder ??= this.workspace.getPages().map((page) => page.id);
    for (let i = -1; i < this.pageOrder.length; i++) {
      const pageId = i < 0 ? fromPageId : this.pageOrder[i]!;
      if (i >= 0 && pageId === fromPageId) continue;
      const graph = this.workspace.getPage(pageId)?.sceneGraph;
      const node = graph?.getNode(id);
      if (!graph || !node) continue;
      if (hasComponent(node, 'componentSet')) return { pageId, setId: node.id };
      const parent =
        node.parentId === null ? undefined : graph.getNode(node.parentId);
      if (parent && hasComponent(parent, 'componentSet'))
        return { pageId, setId: parent.id };
    }
    return null;
  }

  /**
   * `[id, digest]` per used program in id order, the digest of its canonical definition
   * (name included: a program is drawn the same whatever it is called, but hashing the
   * whole definition keeps this one rule rather than a list of fields), or `null` for an
   * id the registry does not hold — a reference that draws nothing until it does — or
   * {@link PROGRAMS_UNAVAILABLE} when the caller passed no registry at all.
   */
  private readPrograms(ids: ReadonlySet<string>): [string, string | null][] {
    return [...ids].sort().map((id) => {
      let digest = this.programDigests.get(id);
      if (digest === undefined) {
        const registry = this.workspace.programs;
        if (registry === undefined) digest = PROGRAMS_UNAVAILABLE;
        else {
          const def = registry.get(id);
          digest = def
            ? sha256(canonicalString(canonicalProgramDefinition(def)))
            : null;
        }
        this.programDigests.set(id, digest);
      }
      return [id, digest];
    });
  }

  private readTokenDigest(): string {
    if (this.tokenDigest === undefined) {
      const store = this.workspace.tokenStore;
      this.tokenDigest = sha256(
        canonicalString([serializeTokenStore(store), store.getBaseFontSize()]),
      );
    }
    return this.tokenDigest;
  }

  /**
   * Registered fonts by text tuple, each digested from its METADATA rather than
   * its bytes. A font resource id is a durable storage identity whose body never
   * changes under it (new bytes are a new resource), so id + tuple + subset and
   * axis metadata identify what renders; hashing the bytes would copy and scan
   * every font on every call (`getFonts` returns defensive copies).
   */
  private readFonts(): readonly {
    readonly key: string;
    readonly digest: string;
  }[] {
    if (this.fonts === undefined) {
      this.fonts = this.workspace
        .getFonts()
        .map(({ bytes: _bytes, ...metadata }) => ({
          key: fontTupleKey(metadata.family, metadata.weight, metadata.italic),
          digest: sha256(canonicalString(metadata)),
        }))
        .sort((a, b) =>
          a.digest < b.digest ? -1 : a.digest > b.digest ? 1 : 0,
        );
    }
    return this.fonts;
  }
}

/**
 * A fingerprint of what one page RENDERS as a preview, or `null` for a missing
 * page: the preset, the page's background, its nodes in pre-order, every
 * component set its instances render (transitively, wherever it lives), the
 * token store when anything binds a token, and the registered fonts its text
 * uses. The page's name is not part of it. Equal fingerprints mean the stored
 * preview still shows the page; `"pf1:"` plus 64 hex.
 */
export function workspacePageFingerprint(
  workspace: PageFingerprintWorkspace,
  pageId: string,
): string | null {
  return new FingerprintRun(workspace).fingerprint(pageId);
}

/**
 * Fingerprints of several pages (every page, in document order, by default) in
 * one pass that reads the shared inputs once. Missing pages are left out.
 */
export function workspacePageFingerprints(
  workspace: PageFingerprintWorkspace,
  pageIds?: readonly string[],
): ReadonlyMap<string, string> {
  const run = new FingerprintRun(workspace);
  const result = new Map<string, string>();
  for (const pageId of pageIds ?? workspace.getPages().map((page) => page.id)) {
    const fingerprint = run.fingerprint(pageId);
    if (fingerprint !== null) result.set(pageId, fingerprint);
  }
  return result;
}
