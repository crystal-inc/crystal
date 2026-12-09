import {
  resolveSceneTarget,
  textRangeReferenceForTarget,
  type SceneGraphLike,
} from '@repo/engine/scene';
import {
  preparePropertySource,
  resolvePropertySourceNode,
} from '@repo/engine/tokens';
import type { ValueSourceWorkspace } from '../../design-document/WorkspaceSceneView';
import {
  getNodeAwareResolutionSnapshot,
  toPropertySourceTokenSnapshot,
} from './effectiveTokenSnapshot';
import type { SetPropertySourceInput } from './setPropertySource';

/** Prepare the authored binding in its effective occurrence and Token Theme context. */
export function prepareWorkspacePropertySource(
  doc: ValueSourceWorkspace,
  graph: SceneGraphLike,
  input: SetPropertySourceInput,
  baseFontSize: number,
) {
  return prepareResolvedWorkspacePropertySource(
    doc,
    graph,
    input,
    baseFontSize,
    resolveSceneTarget({
      pageId: input.pageId,
      graph,
      components: doc.componentIndex,
      target: input.sceneTarget,
    }),
  );
}

export function prepareResolvedWorkspacePropertySource(
  doc: ValueSourceWorkspace,
  graph: SceneGraphLike,
  input: SetPropertySourceInput,
  baseFontSize: number,
  resolvedTarget: ReturnType<typeof resolveSceneTarget>,
) {
  const currentNode =
    resolvedTarget &&
    resolvePropertySourceNode(
      { pageId: input.pageId, graph, components: doc.componentIndex },
      resolvedTarget,
    );
  const tokenSnapshot =
    input.tokenSnapshot ??
    toPropertySourceTokenSnapshot(
      getNodeAwareResolutionSnapshot(doc, input.pageId, input.sceneTarget),
    );
  const textRangeReference =
    resolvedTarget && textRangeReferenceForTarget(resolvedTarget);
  return preparePropertySource({
    sceneTarget: input.sceneTarget,
    bindingTarget: input.bindingTarget,
    authoredSource: input.authoredSource,
    preserveOverrides: input.preserveOverrides,
    tokenSnapshot,
    environment: { baseFontSize },
    ...(currentNode ? { currentNode } : {}),
    ...(input.modifier === undefined ? {} : { modifier: input.modifier }),
    ...(input.textFillScope === true ? { textFillScope: true } : {}),
    ...(textRangeReference ? { textRangeReference } : {}),
  });
}
