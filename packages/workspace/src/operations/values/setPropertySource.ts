import {
  preparePropertySource,
  resolvePropertySourceNode,
  type BindingTarget,
  type PreparedPropertySource,
  type PropertySourceError,
  type PropertySourceResult,
  type PropertySourceSceneTarget,
  type PropertySourceTarget,
  type PropertySourceTokenSnapshot,
  type ColorModifier,
} from '@repo/engine/tokens';
import {
  resolveSceneTarget,
  textRangeReferenceForTarget,
} from '@repo/engine/scene';
import type { ValueSource } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '../../design-document/WorkspaceDoc';
import type { ConsumerAddress } from '../../indexes/ValueSourceIndex';
import type { WorkspaceMutationContext } from '../../mutations';
import { applyEditIntents } from '../applyEditIntents';
import type { ValueSourcePropagationOptions } from './propagateValueSources';
import {
  getNodeAwareResolutionSnapshot,
  toPropertySourceTokenSnapshot,
} from './effectiveTokenSnapshot';
import {
  tokenSetPolicyRefusal,
  tokenSetPolicyRefusalMessage,
} from './tokenSetPolicyRefusal';

export interface SetPropertySourceInput {
  readonly pageId: string;
  readonly sceneTarget: PropertySourceSceneTarget;
  readonly bindingTarget: PropertySourceTarget;
  readonly authoredSource: string | null;
  /** Propagation may supply its owner-filtered / mode-aware resolution view. */
  readonly tokenSnapshot?: PropertySourceTokenSnapshot;
  readonly modifier?: ColorModifier;
  /** Normalize an explicit edit of the displayed text Fill scope before binding. */
  readonly textFillScope?: true;
  readonly preserveOverrides?: boolean;
}

export interface SetPropertySourcesInput {
  readonly pageId: string;
  readonly sceneTarget: PropertySourceSceneTarget;
  readonly bindingTargets: readonly BindingTarget[];
  readonly authoredSource: string;
}

export type PropertySourcesResult =
  | { readonly ok: true; readonly value: readonly PreparedPropertySource[] }
  | { readonly ok: false; readonly error: PropertySourceError };

/**
 * Prepare and commit an atomic fan-out through one node-aware Token snapshot.
 * A failed leg writes nothing; mixed changed/no-op legs commit as one plan and
 * report success, matching apply semantics for multi-target Token types.
 */
export function setPropertySources(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  input: SetPropertySourcesInput,
  options: ValueSourcePropagationOptions = {},
): PropertySourcesResult {
  const tokens = mutation.tokens();
  const graph = mutation.scene(input.pageId);
  const resolvedNode = resolveSceneTarget({
    pageId: input.pageId,
    graph,
    components: doc.componentIndex,
    target: input.sceneTarget,
  });
  const currentNode =
    resolvedNode &&
    resolvePropertySourceNode(
      { pageId: input.pageId, graph, components: doc.componentIndex },
      resolvedNode,
    );
  const tokenSnapshot = toPropertySourceTokenSnapshot(
    getNodeAwareResolutionSnapshot(doc, input.pageId, input.sceneTarget),
  );
  const prepared: PreparedPropertySource[] = [];
  for (const bindingTarget of input.bindingTargets) {
    const result = preparePropertySource({
      sceneTarget: input.sceneTarget,
      bindingTarget,
      authoredSource: input.authoredSource,
      tokenSnapshot,
      environment: { baseFontSize: tokens.getBaseFontSize() },
      ...(currentNode ? { currentNode } : {}),
    });
    if (!result.ok) return result;
    prepared.push(result.value);
  }

  applyEditIntents(doc, mutation, {
    pageId: input.pageId,
    intents: prepared.flatMap(({ intents }) => intents),
  });
  const consumers = input.bindingTargets.map((bindingTarget) => ({
    pageId: input.pageId,
    sceneTarget: input.sceneTarget,
    bindingTarget,
  }));
  for (const address of consumers) {
    doc.propertySourceDiagnostics.resolve(address);
  }
  if (consumers.length > 0) {
    options.onConsumersResolved?.(input.pageId, graph, consumers);
  }
  return { ok: true, value: prepared };
}

/**
 * Prepare and commit one atomic Property source through the canonical edit
 * planner.
 *
 * A binding and the value it drives are two halves of one act, and this is the
 * only place they can come apart. The planner emits both as one set of intents,
 * so a SUCCESSFUL preparation always writes both. A refused one writes NEITHER
 * a value nor a binding — the source it names cannot become the Property's
 * declared driver on the strength of a plan that was turned down.
 *
 * What a refusal may still do is keep a declaration the document ALREADY
 * carries. A source that cannot be evaluated right now — its Token was deleted,
 * a percentage has no basis — stays authored, keeps the value it last produced,
 * and gains a diagnostic, because the world may cooperate again and the user's
 * work is worth keeping. A source the document FORBIDS here is not kept at all;
 * see `tokenSetPolicyRefusal`.
 */
export function setPropertySource(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  input: SetPropertySourceInput,
  options: ValueSourcePropagationOptions = {},
): PropertySourceResult {
  const tokens = mutation.tokens();
  const graph = mutation.scene(input.pageId);
  const resolvedTarget = resolveSceneTarget({
    pageId: input.pageId,
    graph,
    components: doc.componentIndex,
    target: input.sceneTarget,
  });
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
  const prepared = preparePropertySource({
    sceneTarget: input.sceneTarget,
    bindingTarget: input.bindingTarget,
    authoredSource: input.authoredSource,
    preserveOverrides: input.preserveOverrides,
    tokenSnapshot,
    environment: { baseFontSize: tokens.getBaseFontSize() },
    ...(currentNode ? { currentNode } : {}),
    ...(input.modifier === undefined ? {} : { modifier: input.modifier }),
    ...(input.textFillScope === true ? { textFillScope: true } : {}),
    ...(resolvedTarget && textRangeReferenceForTarget(resolvedTarget)
      ? { textRangeReference: textRangeReferenceForTarget(resolvedTarget) }
      : {}),
  });
  const address = consumerAddress(
    prepared.ok
      ? { ...input, bindingTarget: prepared.value.bindingTarget }
      : input,
  );
  if (!prepared.ok) {
    if (input.authoredSource === null) return prepared;
    const source = sourceMetadata(input);
    if (input.textFillScope === true) {
      if (address && carriesSource(doc, address, source))
        doc.propertySourceDiagnostics.record(address, source, prepared.error);
      return prepared;
    }
    // Which of the two refusals is this? A Set that withholds its Tokens has
    // said no to the declaration itself, and recording it anyway is the
    // half-write this fork exists to rule out: the layer would point at a Token
    // that, by its Set's status, can drive nothing, and say so in the panel
    // while the paint stayed where it was.
    const refusal = tokenSetPolicyRefusal(
      doc,
      input.pageId,
      input.sceneTarget,
      input.authoredSource,
      prepared.error,
    );
    if (refusal) {
      // Re-evaluating a source the document ALREADY carries, unchanged, still
      // diagnoses: the Set was turned off underneath a binding that was legal
      // when it was made, and that is exactly the state a designer must see.
      // Nothing is written either way — the source is already what we would
      // have written.
      if (address && carriesSource(doc, address, source)) {
        doc.propertySourceDiagnostics.record(address, source, prepared.error);
      }
      return {
        ok: false,
        error: {
          ...prepared.error,
          message: tokenSetPolicyRefusalMessage(refusal),
        },
      };
    }
    // Everything else is a legal declaration the world has stopped cooperating
    // with: keep it, keep the value it last produced, and say why.
    if (address) {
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
  const resolvedConsumers = materializedConsumers(input, prepared.value);
  if (resolvedConsumers.length > 0) {
    options.onConsumersResolved?.(input.pageId, graph, resolvedConsumers);
  }
  return prepared;
}

function materializedConsumers(
  input: SetPropertySourceInput,
  prepared: Extract<PropertySourceResult, { readonly ok: true }>['value'],
): ConsumerAddress[] {
  if (prepared.bindingTarget.kind !== 'composite') {
    return [
      {
        pageId: input.pageId,
        sceneTarget: input.sceneTarget,
        bindingTarget: prepared.bindingTarget,
      },
    ];
  }
  const consumers: ConsumerAddress[] = [];
  for (const intent of prepared.intents) {
    if (intent.kind !== 'set-binding-source') continue;
    consumers.push({
      pageId: input.pageId,
      sceneTarget: intent.target,
      bindingTarget: intent.binding,
    });
  }
  return consumers;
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

/**
 * Does the document already carry exactly this source at this address? The
 * question separates re-evaluating a declaration from making one, which is the
 * whole difference between diagnosing a binding and inventing it.
 */
function carriesSource(
  doc: WorkspaceDoc,
  address: ConsumerAddress,
  source: ValueSource,
): boolean {
  const existing = doc.valueSourceIndex.getSource(address);
  return (
    existing !== undefined &&
    existing.source === source.source &&
    JSON.stringify(existing.modifier) === JSON.stringify(source.modifier)
  );
}

function sourceMetadata(input: SetPropertySourceInput): ValueSource {
  return {
    source: input.authoredSource!,
    ...(input.modifier === undefined ? {} : { modifier: input.modifier }),
  };
}
