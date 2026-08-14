import {
  preparePropertySource,
  type PropertySourceResult,
  type SizingPropertySourceTarget,
  type TokenValue,
} from '@repo/engine/tokens';
import type { SceneTarget } from '@repo/engine/scene';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import type { WorkspaceMutationContext } from '../../mutations';
import { applyEditIntents } from '../applyEditIntents';

export interface SetPropertySourceInput {
  readonly pageId: string;
  readonly sceneTarget: SceneTarget;
  readonly propertyTarget: SizingPropertySourceTarget;
  readonly authoredSource: string | null;
}

/**
 * Prepare and commit one Sizing Width/Height source through the canonical edit
 * planner. Preparation completes before any scene write, so an invalid source
 * cannot leave binding metadata or a materialized value behind.
 */
export function setPropertySource(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  input: SetPropertySourceInput,
): PropertySourceResult {
  const variables = mutation.variables();
  const prepared = preparePropertySource({
    sceneTarget: input.sceneTarget,
    propertyTarget: input.propertyTarget,
    authoredSource: input.authoredSource,
    tokenSnapshot: { values: tokenValues(variables.getFlatContext()) },
    environment: { baseFontSize: variables.getBaseFontSize() },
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
