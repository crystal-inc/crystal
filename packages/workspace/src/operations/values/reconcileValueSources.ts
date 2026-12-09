import type { PropertySourceResult } from '@repo/engine/tokens';
import type { ConsumerAddress } from '../../indexes/ValueSourceIndex';
import type { ValueSourceWorkspace } from '../../design-document/WorkspaceSceneView';
import type { WriteSlices } from '../writeInSlices';
import { createWorkspaceMutationContext } from '../../mutations/WorkspaceMutationContext';
import {
  consumersForChangedPaths,
  propagateConsumerValueSources,
  propagateConsumerValueSourcesInSlices,
  consumersForChangedContext,
  type ValueSourcePropagationOptions,
  type ValueSourceResolutionSnapshot,
} from './propagateValueSources';

export type ValueSourceInvalidation = (
  | {
      readonly kind: 'paths';
      readonly paths: Set<string>;
      readonly consumers?: readonly ConsumerAddress[];
    }
  | {
      readonly kind: 'context';
      readonly before: ValueSourceResolutionSnapshot;
      readonly consumers?: readonly ConsumerAddress[];
    }
  /** Every consumer: settle a document whose consumers were never resolved. */
  | { readonly kind: 'environment' }
  | {
      readonly kind: 'consumers';
      readonly consumers: readonly ConsumerAddress[];
    }
) & {
  /**
   * Bindings the write itself declared (new or changed sources). One whose
   * layer cannot take it refuses the write; every other binding is carried,
   * and an unwritable carried one is diagnosed.
   */
  readonly declared?: readonly ConsumerAddress[];
};

function consumersForInvalidation(
  doc: ValueSourceWorkspace,
  invalidation: ValueSourceInvalidation,
  options: ValueSourcePropagationOptions,
): readonly ConsumerAddress[] {
  switch (invalidation.kind) {
    case 'consumers':
      return invalidation.consumers;
    case 'paths':
      return [
        ...consumersForChangedPaths(doc, invalidation.paths, options),
        ...(invalidation.consumers ?? []),
      ];
    case 'context':
      return [
        ...consumersForChangedContext(doc, invalidation.before, options),
        ...(invalidation.consumers ?? []),
      ];
    case 'environment':
      return doc.valueSourceIndex.getAllConsumers();
  }
}

/** Settle an external document write inside its existing atomic transaction. */
export function reconcileValueSources(
  doc: ValueSourceWorkspace,
  invalidation: ValueSourceInvalidation,
  options: ValueSourcePropagationOptions = {},
): readonly PropertySourceResult[] {
  const mutation = createWorkspaceMutationContext(doc);
  try {
    return propagateConsumerValueSources(
      doc,
      mutation.context,
      consumersForInvalidation(doc, invalidation, options),
      options,
      invalidation.declared,
    );
  } finally {
    mutation.close();
  }
}

/** Reconcile with the same write budget as the patch that authored the bindings. */
export async function reconcileValueSourcesInSlices(
  doc: ValueSourceWorkspace,
  invalidation: ValueSourceInvalidation,
  slices: WriteSlices,
  options: ValueSourcePropagationOptions = {},
): Promise<void> {
  const mutation = createWorkspaceMutationContext(doc);
  try {
    const consumers = consumersForInvalidation(doc, invalidation, options);
    await propagateConsumerValueSourcesInSlices(
      doc,
      mutation.context,
      consumers,
      slices,
      options,
      invalidation.declared,
    );
  } finally {
    mutation.close();
  }
}
