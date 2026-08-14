import {
  preparePropertySource,
  type PropertySourceResult,
  type PropertySourceSceneTarget,
  type PropertySourceTokenSnapshot,
  type TokenValue,
} from '@repo/engine/tokens';
import type { BindingTarget } from '@repo/engine/variables';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import type { WorkspaceMutationContext } from '../../mutations';
import { applyEditIntents } from '../applyEditIntents';

export interface SetPropertySourceInput {
  readonly pageId: string;
  readonly sceneTarget: PropertySourceSceneTarget;
  readonly bindingTarget: BindingTarget;
  readonly authoredSource: string | null;
  /** Propagation may supply its owner-filtered / mode-aware resolution view. */
  readonly tokenSnapshot?: PropertySourceTokenSnapshot;
}

/**
 * Prepare and commit one numeric Property source through the canonical edit
 * planner. Preparation completes before any scene write, so an invalid source
 * cannot leave binding metadata or a materialized value behind.
 */
export function setPropertySource(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  input: SetPropertySourceInput,
): PropertySourceResult {
  const variables = mutation.variables();
  const currentNode = mutation
    .scene(input.pageId)
    .getNode(input.sceneTarget.nodeId);
  const prepared = preparePropertySource({
    sceneTarget: input.sceneTarget,
    bindingTarget: input.bindingTarget,
    authoredSource: input.authoredSource,
    tokenSnapshot: input.tokenSnapshot ?? {
      values: tokenValues(variables.getFlatContext()),
    },
    environment: { baseFontSize: variables.getBaseFontSize() },
    ...(currentNode ? { currentNode } : {}),
  });
  if (!prepared.ok) return prepared;

  applyEditIntents(doc, mutation, {
    pageId: input.pageId,
    intents: prepared.value.intents,
  });
  return prepared;
}

function tokenValues(
  context: ReadonlyMap<string, { readonly value: TokenValue }>,
): ReadonlyMap<string, TokenValue> {
  return new Map(
    [...context].map(([path, variable]) => [path, variable.value]),
  );
}
