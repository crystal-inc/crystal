import {
  hasComponent,
  textFragmentToPmJson,
  type BaseNode,
} from '@repo/engine/nodes';
import type { WorkspaceDoc, WorkspaceMutationContext } from '@repo/workspace';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { E2EScenarioEntry } from './scenarioCatalog';

export interface RebuiltE2EScenario {
  readonly pageIds: ReadonlyMap<string, string>;
  readonly activePageId: string;
  readonly sceneFingerprints: ReadonlyMap<string, string>;
  readonly tokenFingerprint: string;
}

/** The Token domain a scenario is entitled to see: its Sets, and the Themes and
 *  Groups that decide which of them a path resolves in. Recorded at rebuild and
 *  checked again at validation, so anything an earlier scenario left behind is
 *  named where it happened rather than misread as a broken apply five tests
 *  later. */
interface TokenDomainReads {
  getSets(): ReadonlyMap<
    string,
    { readonly id: string; readonly name: string }
  >;
  getTokenThemes(): ReadonlyMap<
    string,
    { readonly id: string; readonly name: string }
  >;
  getTokenThemeGroups(): ReadonlyMap<
    string,
    { readonly id: string; readonly name: string }
  >;
  getActiveTokenThemes(): ReadonlyMap<string, string>;
}

export function tokenDomainFingerprint(tokens: TokenDomainReads): string {
  return JSON.stringify({
    sets: [...tokens.getSets().values()]
      .map((set) => `${set.id}:${set.name}`)
      .sort(),
    themes: [...tokens.getTokenThemes().values()]
      .map((theme) => `${theme.id}:${theme.name}`)
      .sort(),
    groups: [...tokens.getTokenThemeGroups().values()]
      .map((group) => `${group.id}:${group.name}`)
      .sort(),
    active: [...tokens.getActiveTokenThemes().entries()]
      .map(([groupId, themeId]) => `${groupId}=${themeId}`)
      .sort(),
  });
}

function isPositionOwnedByParentLayout(
  graph: SceneGraphLike,
  node: BaseNode,
): boolean {
  if (
    node.parentId === null ||
    !hasComponent(node, 'layoutChild') ||
    node.components.layoutChild.participation !== 'flow'
  ) {
    return false;
  }
  const parent = graph.getNode(node.parentId);
  return (
    parent !== undefined &&
    hasComponent(parent, 'children') &&
    parent.components.children.flexLayout !== null
  );
}

function serializeNode(graph: SceneGraphLike, node: BaseNode): unknown {
  const components: Record<string, unknown> = { ...node.components };
  const transform: Record<string, unknown> = {
    ...node.components.transform,
  };
  const positionOwnedByParentLayout = isPositionOwnedByParentLayout(
    graph,
    node,
  );
  if (positionOwnedByParentLayout) {
    // Flow children are positioned by their parent after text metrics and
    // nested layouts settle. Their stored x/y values are projections, not
    // authored fixture state; absolute children still own both coordinates.
    delete transform.x;
    delete transform.y;
    if (
      hasComponent(node, 'layoutChild') &&
      node.components.layoutChild.sizing.horizontal !== 'fixed'
    ) {
      delete transform.width;
    }
    if (
      hasComponent(node, 'layoutChild') &&
      node.components.layoutChild.sizing.vertical !== 'fixed'
    ) {
      delete transform.height;
    }
  }
  if (hasComponent(node, 'children')) {
    const flexLayout = node.components.children.flexLayout;
    if (flexLayout?.sizing.horizontal === 'hug') {
      delete transform.width;
    }
    if (flexLayout?.sizing.vertical === 'hug') {
      delete transform.height;
    }
  }
  if (hasComponent(node, 'text')) {
    // Auto-resize text is projected after the scenario transaction commits.
    // Font metrics may resolve one pixel differently across browser and native
    // renderers, so renderer-owned axes are not authored fixture state.
    if (
      node.components.text.autoResize === 'auto-width' ||
      node.components.text.autoResize === 'auto-both'
    ) {
      delete transform.width;
    }
    if (
      node.components.text.autoResize === 'auto-width' ||
      node.components.text.autoResize === 'auto-height' ||
      node.components.text.autoResize === 'auto-both'
    ) {
      delete transform.height;
    }
    components.text = {
      ...node.components.text,
      doc: textFragmentToPmJson(node.components.text.doc),
    };
  }
  components.transform = transform;
  return {
    id: node.id,
    type: node.type,
    name: node.name,
    parentId: node.parentId,
    components,
  };
}

export function sceneFingerprint(graph: SceneGraphLike): string {
  const publicNames = new Set<string>();
  for (const node of graph.getAllNodes().values()) {
    if (publicNames.has(node.name)) {
      throw new Error(
        `E2E scenarios require a unique public node name; duplicate ${JSON.stringify(node.name)}`,
      );
    }
    publicNames.add(node.name);
  }
  return JSON.stringify(
    [...graph.getAllNodes().values()]
      .map((node) => serializeNode(graph, node))
      .sort((left, right) =>
        JSON.stringify(left).localeCompare(JSON.stringify(right)),
      ),
  );
}

function reconcilePages(
  doc: WorkspaceDoc,
  entry: E2EScenarioEntry,
): ReadonlyMap<string, string> {
  const existing = [...doc.getPages()];
  const pageIds = new Map<string, string>();

  for (const [index, definition] of entry.pages.entries()) {
    const current = existing[index];
    const pageId = current?.id ?? doc.addPage(definition.name);
    if (doc.getPage(pageId)?.name !== definition.name) {
      doc.renamePage(pageId, definition.name);
    }
    pageIds.set(definition.key, pageId);
  }

  for (const extra of existing.slice(entry.pages.length)) {
    doc.removePage(extra.id);
  }
  doc.reorderPages([...pageIds.values()]);
  return pageIds;
}

/**
 * Take the WHOLE Token domain back to empty — Sets, Token Themes, and the
 * Groups that hold them.
 *
 * The Sets alone are not the whole of it. A Token Theme decides WHICH Set a
 * path resolves in, and the Group holds the one that is active, so a Theme
 * surviving into the next scenario keeps answering lookups that scenario never
 * asked it — and a Theme naming Sets that have just been removed answers with
 * nothing at all, leaving every freshly seeded Set out of the resolution
 * context. The symptom is silent and looks nothing like its cause: a Token
 * applies, the binding is written, and the property simply keeps its old value.
 *
 * Groups go first: removing a Group is what drops its active choice, so
 * clearing them before the Themes leaves no entry pointing at a Theme that is
 * about to disappear.
 */
function clearTokens(mutation: WorkspaceMutationContext): void {
  const tokens = mutation.tokens();
  for (const groupId of [...tokens.getTokenThemeGroups().keys()]) {
    tokens.removeTokenThemeGroup(groupId);
  }
  for (const themeId of [...tokens.getTokenThemes().keys()]) {
    tokens.removeTokenTheme(themeId);
  }
  for (const setId of [...tokens.getSets().keys()]) {
    tokens.removeSet(setId);
  }
}

export function rebuildE2EScenario(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  entry: E2EScenarioEntry,
): RebuiltE2EScenario {
  const pageIds = reconcilePages(doc, entry);
  const pages = new Map<string, SceneGraphLike>();

  for (const definition of entry.pages) {
    const pageId = pageIds.get(definition.key);
    if (!pageId) {
      throw new Error(
        `E2E scenario ${JSON.stringify(entry.id)} omitted page ${JSON.stringify(definition.key)}`,
      );
    }
    const scene = mutation.scene(pageId);
    for (const rootId of scene.getRootIds()) scene.removeNode(rootId);
    pages.set(definition.key, scene);
  }

  clearTokens(mutation);
  entry.build({ pages, tokens: mutation.tokens() });

  const activePageId = pageIds.get(entry.activePageKey);
  if (!activePageId) {
    throw new Error(
      `E2E scenario ${JSON.stringify(entry.id)} has an unknown active page`,
    );
  }
  return {
    pageIds,
    activePageId,
    sceneFingerprints: new Map(
      [...pages].map(([key, graph]) => [key, sceneFingerprint(graph)]),
    ),
    tokenFingerprint: tokenDomainFingerprint(mutation.tokens()),
  };
}
