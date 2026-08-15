import {
  preparePropertySource,
  type PropertySourceResult,
  type PropertySourceSceneTarget,
  type PropertySourceTarget,
  type PropertySourceTokenSnapshot,
  type TokenValue,
} from '@repo/engine/tokens';
import type { ColorModifier } from '@repo/engine/variables';
import { resolveSceneTarget } from '@repo/engine/scene';
import type { ValueSource } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import type { ConsumerAddress } from '../../indexes/ValueSourceIndex';
import type { WorkspaceMutationContext } from '../../mutations';
import { applyEditIntents } from '../applyEditIntents';

export interface SetPropertySourceInput {
  readonly pageId: string;
  readonly sceneTarget: PropertySourceSceneTarget;
  readonly bindingTarget: PropertySourceTarget;
  readonly authoredSource: string | null;
  /** Propagation may supply its owner-filtered / mode-aware resolution view. */
  readonly tokenSnapshot?: PropertySourceTokenSnapshot;
  readonly modifier?: ColorModifier;
}

/**
 * Prepare and commit one atomic Property source through the canonical edit
 * planner. An invalid source updates only the authored binding and diagnostic;
 * its prior materialized value remains untouched for deterministic recovery.
 */
export function setPropertySource(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  input: SetPropertySourceInput,
): PropertySourceResult {
  const variables = mutation.variables();
  const graph = mutation.scene(input.pageId);
  const currentNode = resolveSceneTarget({
    pageId: input.pageId,
    graph,
    components: doc.componentIndex,
    target: input.sceneTarget,
  })?.node;
  const tokenSnapshot = input.tokenSnapshot ?? {
    values: tokenValues(variables.getFlatContext()),
    enabledPaths: variables.getEnabledPaths(),
  };
  const prepared = preparePropertySource({
    sceneTarget: input.sceneTarget,
    bindingTarget: input.bindingTarget,
    authoredSource: input.authoredSource,
    tokenSnapshot,
    environment: { baseFontSize: variables.getBaseFontSize() },
    ...(currentNode ? { currentNode } : {}),
    ...(input.modifier === undefined ? {} : { modifier: input.modifier }),
  });
  const address = consumerAddress(input);
  if (!prepared.ok) {
    if (address && input.authoredSource !== null) {
      const source = sourceMetadata(input);
      applyEditIntents(doc, mutation, {
        pageId: input.pageId,
        intents: [
          {
            kind: 'set-binding-source',
            target: input.sceneTarget,
            binding: address.bindingTarget,
            source,
          },
        ],
      });
      doc.propertySourceDiagnostics.record(address, source, prepared.error);
    }
    return prepared;
  }

  const wasInvalid =
    address !== null &&
    doc.propertySourceDiagnostics.get(address) !== undefined;
  const plans = applyEditIntents(doc, mutation, {
    pageId: input.pageId,
    intents: prepared.value.intents,
  });
  if (address && input.authoredSource !== null) {
    doc.propertySourceDiagnostics.resolve(address);
  }
  if (plans.length === 0) {
    if (wasInvalid) return prepared;
    return {
      ok: false,
      error: {
        code: 'no-op',
        propertyTarget: prepared.value.propertyTarget,
        message: `Property '${prepared.value.propertyTarget}' is already up to date`,
      },
    };
  }
  return prepared;
}

function consumerAddress(
  input: SetPropertySourceInput,
): ConsumerAddress | null {
  if (input.bindingTarget.kind === 'composite') return null;
  return {
    pageId: input.pageId,
    sceneTarget: input.sceneTarget,
    bindingTarget: input.bindingTarget,
  };
}

function sourceMetadata(input: SetPropertySourceInput): ValueSource {
  return {
    source: input.authoredSource!,
    ...(input.modifier === undefined ? {} : { modifier: input.modifier }),
  };
}

function tokenValues(
  context: ReadonlyMap<string, { readonly value: TokenValue }>,
): ReadonlyMap<string, TokenValue> {
  return new Map(
    [...context].map(([path, variable]) => [path, variable.value]),
  );
}
